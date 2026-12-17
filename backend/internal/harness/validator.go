package harness

import (
	"fmt"
	"regexp"
	"strings"
)

var validPluginIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9\-]{1,48}$`)

var allowedPermissions = map[string]bool{
	"records:rw":     true,
	"vault:read":     true,
	"calendar:write": true,
	"script:exec":    true,
}

var allowedUIBlocks = map[string]bool{
	"kpi_grid":      true,
	"data_table":    true,
	"record_form":   true,
	"markdown_card": true,
	"action_bar":    true,
}

// ValidateSpec enforces structural and safety rules before a plugin enters staging or active state.
func ValidateSpec(spec *PluginSpec) error {
	spec.ID = strings.TrimSpace(strings.ToLower(spec.ID))
	if !validPluginIDRe.MatchString(spec.ID) {
		return fmt.Errorf("invalid plugin id %q: use lowercase alphanumeric and hyphens (2-49 chars)", spec.ID)
	}
	if strings.TrimSpace(spec.Name) == "" {
		return fmt.Errorf("plugin name is required")
	}
	if spec.Version == "" {
		spec.Version = "1.0.0"
	}
	if spec.Icon == "" {
		spec.Icon = "Sparkles"
	}
	for _, perm := range spec.Permissions {
		if !allowedPermissions[perm] {
			return fmt.Errorf("unsupported permission %q", perm)
		}
	}
	for _, blk := range spec.UISchema {
		if !allowedUIBlocks[blk.Type] {
			return fmt.Errorf("unsupported UI block type %q", blk.Type)
		}
	}
	for _, act := range spec.Actions {
		if strings.TrimSpace(act.Name) == "" {
			return fmt.Errorf("action name cannot be empty")
		}
		if act.Type == "script" {
			hasPerm := false
			for _, p := range spec.Permissions {
				if p == "script:exec" {
					hasPerm = true
					break
				}
			}
			if !hasPerm {
				return fmt.Errorf("script action %q requires permission script:exec", act.Name)
			}
			for _, arg := range act.Command {
				if strings.Contains(arg, "..") {
					return fmt.Errorf("script argument %q cannot contain '..'", arg)
				}
			}
		}
	}
	return nil
}
