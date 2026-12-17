//go:build !windows

package api

import (
	"context"
	"os/exec"
)

func hideConsoleWindow(_ *exec.Cmd) {}

func shellCommand(ctx context.Context, command string) *exec.Cmd {
	return exec.CommandContext(ctx, "sh", "-c", command)
}

func decodeShellBytes(b []byte) string {
	return string(b)
}
