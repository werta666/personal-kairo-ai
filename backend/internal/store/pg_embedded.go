package store

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/xi2/xz"

	"kairo/backend/internal/config"
)

const embeddedPGVersion = "16.9.0"

// Store owns the PostgreSQL connection pool and optional silent managed local PostgreSQL lifecycle.
type Store struct {
	Pool       *pgxpool.Pool
	DSN        string
	pgCmd      *exec.Cmd
	pgBinDir   string
	pgDataDir  string
	pgJob      *processJob
	managed    bool
}

// Open initializes PostgreSQL (external if DatabaseURL is set, otherwise silent bundled PostgreSQL) and runs migrations.
func Open(ctx context.Context, cfg config.Config) (*Store, error) {
	s := &Store{}
	dsn := strings.TrimSpace(cfg.DatabaseURL)

	if dsn == "" {
		managedDSN, err := s.startManagedPG(ctx, cfg)
		if err != nil {
			_ = s.Close()
			return nil, err
		}
		dsn = managedDSN
	}

	poolCfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		_ = s.Close()
		return nil, fmt.Errorf("parse postgres dsn: %w", err)
	}
	poolCfg.MaxConns = 12
	poolCfg.MinConns = 1

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		_ = s.Close()
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		_ = s.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}

	s.Pool = pool
	s.DSN = dsn

	if err := s.Migrate(ctx); err != nil {
		_ = s.Close()
		return nil, fmt.Errorf("run migrations: %w", err)
	}

	return s, nil
}

// Close closes the pgx pool and gracefully shuts down the bundled PostgreSQL instance.
func (s *Store) Close() error {
	if s.Pool != nil {
		s.Pool.Close()
		s.Pool = nil
	}
	if !s.managed {
		return nil
	}
	s.managed = false

	if s.pgBinDir != "" && s.pgDataDir != "" {
		pgCtl := pgBinPath(s.pgBinDir, "pg_ctl")
		stopCmd := exec.Command(pgCtl, "stop", "-D", s.pgDataDir, "-m", "fast", "-w", "-t", "5")
		configureSilentCmd(stopCmd)
		_ = stopCmd.Run()
	}
	if s.pgCmd != nil && s.pgCmd.Process != nil {
		done := make(chan error, 1)
		go func() { done <- s.pgCmd.Wait() }()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			_ = s.pgCmd.Process.Kill()
		}
		s.pgCmd = nil
	}
	if s.pgJob != nil {
		s.pgJob.Close()
		s.pgJob = nil
	}
	return nil
}

func (s *Store) startManagedPG(ctx context.Context, cfg config.Config) (string, error) {
	pgDir := filepath.Join(cfg.WorkspaceDir, ".kairo")
	cacheDir := filepath.Join(pgDir, "pg-cache")
	runtimeDir := filepath.Join(pgDir, "pg-runtime")
	dataDir := filepath.Join(pgDir, "pg-data")
	for _, d := range []string{cacheDir, runtimeDir, dataDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return "", fmt.Errorf("create pg dir %s: %w", d, err)
		}
	}

	if err := ensurePGBinaries(cacheDir, runtimeDir); err != nil {
		return "", err
	}

	// Only initialize cluster if PG_VERSION is missing.
	if _, err := os.Stat(filepath.Join(dataDir, "PG_VERSION")); os.IsNotExist(err) {
		initdb := pgBinPath(runtimeDir, "initdb")
		cmd := exec.Command(initdb, "-A", "trust", "-U", "kairo", "-E", "UTF8", "--locale=C", "-D", dataDir)
		configureSilentCmd(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			return "", fmt.Errorf("initdb failed: %w\n%s", err, string(out))
		}
	}

	// Remove stale postmaster.pid if leftover from crash.
	_ = os.Remove(filepath.Join(dataDir, "postmaster.pid"))

	port, err := pickPGPort(cfg.PGPort)
	if err != nil {
		return "", err
	}

	job, _ := newProcessJob()
	s.pgJob = job
	s.pgBinDir = runtimeDir
	s.pgDataDir = dataDir
	s.managed = true

	postgresExe := pgBinPath(runtimeDir, "postgres")
	logFile, _ := os.OpenFile(filepath.Join(pgDir, "postgres.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)

	args := []string{"-D", dataDir, "-p", strconv.FormatUint(uint64(port), 10), "-h", "127.0.0.1"}
	if runtime.GOOS != "windows" {
		args = append(args, "-k", runtimeDir)
	}
	cmd := exec.Command(postgresExe, args...)
	configureSilentCmd(cmd)
	if logFile != nil {
		cmd.Stdout = logFile
		cmd.Stderr = logFile
	}
	if err := cmd.Start(); err != nil {
		if logFile != nil {
			_ = logFile.Close()
		}
		return "", fmt.Errorf("start postgres: %w", err)
	}
	if logFile != nil {
		_ = logFile.Close()
	}
	s.pgCmd = cmd
	if job != nil {
		_ = job.Assign(cmd.Process.Pid)
	}

	adminDSN := fmt.Sprintf("postgres://kairo:kairo@127.0.0.1:%d/postgres?sslmode=disable", port)
	if err := waitForPG(ctx, adminDSN, 30*time.Second); err != nil {
		logTail, _ := os.ReadFile(filepath.Join(pgDir, "postgres.log"))
		return "", fmt.Errorf("postgres readiness failed: %w\n%s", err, string(logTail))
	}

	if err := ensureDatabaseExists(ctx, adminDSN, "kairo"); err != nil {
		return "", fmt.Errorf("create kairo database: %w", err)
	}

	return fmt.Sprintf("postgres://kairo:kairo@127.0.0.1:%d/kairo?sslmode=disable", port), nil
}

func ensurePGBinaries(cacheDir, runtimeDir string) error {
	postgresBin := pgBinPath(runtimeDir, "postgres")
	if _, err := os.Stat(postgresBin); err == nil {
		return nil
	}

	osName := runtime.GOOS
	archName := runtime.GOARCH
	txzName := fmt.Sprintf("embedded-postgres-binaries-%s-%s-%s.txz", osName, archName, embeddedPGVersion)
	cacheFile := filepath.Join(cacheDir, txzName)

	if _, err := os.Stat(cacheFile); os.IsNotExist(err) {
		if err := downloadPGTxz(osName, archName, embeddedPGVersion, cacheFile); err != nil {
			return err
		}
	}

	return extractTxz(cacheFile, runtimeDir)
}

func downloadPGTxz(osName, archName, version, destTxz string) error {
	hosts := []string{
		"https://repo1.maven.org/maven2",
		"https://maven.aliyun.com/repository/central",
	}
	var lastErr error
	for _, host := range hosts {
		url := fmt.Sprintf("%s/io/zonky/test/postgres/embedded-postgres-binaries-%s-%s/%s/embedded-postgres-binaries-%s-%s-%s.jar",
			host, osName, archName, version, osName, archName, version)
		resp, err := http.Get(url)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode != http.StatusOK {
			_ = resp.Body.Close()
			lastErr = fmt.Errorf("HTTP %d from %s", resp.StatusCode, host)
			continue
		}
		body, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if err != nil {
			lastErr = err
			continue
		}
		zr, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
		if err != nil {
			lastErr = err
			continue
		}
		for _, f := range zr.File {
			if !f.FileInfo().IsDir() && strings.HasSuffix(f.Name, ".txz") {
				rc, err := f.Open()
				if err != nil {
					lastErr = err
					break
				}
				tmp := destTxz + ".tmp"
				out, err := os.Create(tmp)
				if err != nil {
					_ = rc.Close()
					return err
				}
				_, copyErr := io.Copy(out, rc)
				_ = rc.Close()
				_ = out.Close()
				if copyErr != nil {
					_ = os.Remove(tmp)
					return copyErr
				}
				return os.Rename(tmp, destTxz)
			}
		}
	}
	return fmt.Errorf("download postgres binaries failed: %v", lastErr)
}

func extractTxz(txzPath, destDir string) error {
	f, err := os.Open(txzPath)
	if err != nil {
		return err
	}
	defer f.Close()

	xzr, err := xz.NewReader(f, 0)
	if err != nil {
		return err
	}
	tr := tar.NewReader(xzr)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		target := filepath.Join(destDir, filepath.FromSlash(hdr.Name))
		if !strings.HasPrefix(filepath.Clean(target), filepath.Clean(destDir)) {
			continue
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			_ = os.MkdirAll(target, 0o755)
		case tar.TypeReg:
			_ = os.MkdirAll(filepath.Dir(target), 0o755)
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hdr.Mode)|0o755)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(out, tr)
			_ = out.Close()
			if copyErr != nil {
				return copyErr
			}
		}
	}
	return nil
}

func pgBinPath(binDir, name string) string {
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(binDir, "bin", name)
}

func pickPGPort(preferred uint32) (uint32, error) {
	if preferred == 0 {
		preferred = 15432
	}
	if ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", preferred)); err == nil {
		_ = ln.Close()
		return preferred, nil
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return uint32(ln.Addr().(*net.TCPAddr).Port), nil
}

func waitForPG(ctx context.Context, dsn string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	var lastErr error
	for time.Now().Before(deadline) {
		pCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		pool, err := pgxpool.New(pCtx, dsn)
		if err == nil {
			err = pool.Ping(pCtx)
			pool.Close()
			if err == nil {
				cancel()
				return nil
			}
		}
		cancel()
		lastErr = err
		time.Sleep(250 * time.Millisecond)
	}
	return fmt.Errorf("timeout waiting for postgres: %v", lastErr)
}

func ensureDatabaseExists(ctx context.Context, adminDSN, dbName string) error {
	pool, err := pgxpool.New(ctx, adminDSN)
	if err != nil {
		return err
	}
	defer pool.Close()

	var exists bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1)`, dbName).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		_, err = pool.Exec(ctx, fmt.Sprintf(`CREATE DATABASE %s`, dbName))
	}
	return err
}
