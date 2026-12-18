//go:build !windows

package eino

import (
	"context"
	"os/exec"
)

func hideEinoCmd(_ *exec.Cmd) {}

func einoShellCommand(ctx context.Context, command string) *exec.Cmd {
	return exec.CommandContext(ctx, "sh", "-c", command)
}

func decodeEinoShellBytes(b []byte) string {
	return string(b)
}
