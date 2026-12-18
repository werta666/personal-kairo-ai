package harness

import "encoding/json"

// UIBlock represents a declarative Apple-style UI block or nested HTML/CSS widget rendered by the frontend.
type UIBlock struct {
	Type       string         `json:"type"` // kpi_grid | data_table | record_form | markdown_card | action_bar | html_widget
	Title      string         `json:"title"`
	Collection string         `json:"collection,omitempty"`
	Table      string         `json:"table,omitempty"`
	Content    string         `json:"content,omitempty"`
	HTML       string         `json:"html,omitempty"`
	CSS        string         `json:"css,omitempty"`
	Height     int            `json:"height,omitempty"`
	Metrics    []KPIMetric    `json:"metrics,omitempty"`
	Columns    []TableColumn  `json:"columns,omitempty"`
	Fields     []FormField    `json:"fields,omitempty"`
	Actions    []UIActionBtn  `json:"actions,omitempty"`
	Props      map[string]any `json:"props,omitempty"`
}

type PluginColumnSpec struct {
	Name     string `json:"name"`
	Type     string `json:"type"` // text | int | number | bool | date | timestamptz | json
	Required bool   `json:"required,omitempty"`
	Default  string `json:"default,omitempty"`
}

type PluginTableSpec struct {
	Name        string             `json:"name"`
	Description string             `json:"description,omitempty"`
	Columns     []PluginColumnSpec `json:"columns"`
}

type KPIMetric struct {
	Label   string `json:"label"`
	Field   string `json:"field,omitempty"`
	Agg     string `json:"agg,omitempty"` // count | sum | count_where
	Equals  string `json:"equals,omitempty"`
	Value   string `json:"value,omitempty"`
	Tone    string `json:"tone,omitempty"` // neutral | blue | green | amber | red
}

type TableColumn struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Type  string `json:"type,omitempty"` // text | badge | date | number
}

type FormField struct {
	Key      string   `json:"key"`
	Label    string   `json:"label"`
	Type     string   `json:"type"` // text | date | number | select | textarea
	Required bool     `json:"required,omitempty"`
	Options  []string `json:"options,omitempty"`
}

type UIActionBtn struct {
	Label  string `json:"label"`
	Action string `json:"action"`
	Style  string `json:"style,omitempty"` // primary | secondary
}

type PluginAction struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Type        string   `json:"type"` // record_upsert | table_insert | table_query | script
	Collection  string   `json:"collection,omitempty"`
	Table       string   `json:"table,omitempty"`
	Command     []string `json:"command,omitempty"`
}

type PluginSpec struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Description  string            `json:"description"`
	Icon         string            `json:"icon"`
	Version      string            `json:"version"`
	SidebarEntry bool              `json:"sidebar_entry"`
	Permissions  []string          `json:"permissions"`
	Tables       []PluginTableSpec `json:"tables,omitempty"`
	UISchema     []UIBlock         `json:"ui_schema"`
	Actions      []PluginAction    `json:"actions"`
	Hooks        []string          `json:"hooks,omitempty"`
}

func (p PluginSpec) MarshalManifest() json.RawMessage {
	b, _ := json.Marshal(map[string]any{
		"permissions": p.Permissions,
		"tables":      p.Tables,
		"actions":     p.Actions,
		"hooks":       p.Hooks,
	})
	return b
}
