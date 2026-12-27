package test

import (
	"fmt"
	"os"
	"testing"
)

func TestMain(m *testing.M) {
	if getDriverFromEnv() == "mysql" {
		if _, err := getMySQLVariant(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	defer TerminateContainers()
	m.Run() //nolint:revive // Exit code is handled by test runner.
}
