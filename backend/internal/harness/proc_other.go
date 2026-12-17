//go:build !windows

package harness

import "os/exec"

func hideCmdWindow(_ *exec.Cmd) {}
