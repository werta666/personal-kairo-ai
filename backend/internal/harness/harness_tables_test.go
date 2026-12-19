package harness

import (
	"testing"

	"kairo/backend/internal/store"
)

func TestValidateSpecWithHTMLWidgetAndTables(t *testing.T) {
	spec := &PluginSpec{
		ID:          "sales-crm",
		Name:        "客户跟进台",
		Description: "含专属表与 HTML/CSS 嵌套视图",
		Permissions: []string{"tables:rw", "records:rw"},
		Tables: []PluginTableSpec{{
			Name: "leads",
			Columns: []PluginColumnSpec{
				{Name: "customer", Type: "text", Required: true},
				{Name: "amount", Type: "number"},
			},
		}},
		UISchema: []UIBlock{{
			Type:  "html_widget",
			Title: "漏斗概览",
			HTML:  `<div class="box">CRM</div>`,
			CSS:   `.box{color:var(--accent)}`,
		}},
	}
	if err := ValidateSpec(spec); err != nil {
		t.Fatalf("expected valid spec with tables & html_widget, got %v", err)
	}

	phys, err := store.PluginPhysicalTableName(spec.ID, "leads")
	if err != nil || phys != "ext_sales_crm_leads" {
		t.Fatalf("unexpected physical table name %q (err=%v)", phys, err)
	}

	bad := &PluginSpec{
		ID:   "sales-crm",
		Name: "bad",
		Tables: []PluginTableSpec{{
			Name:    "DROP TABLE;",
			Columns: []PluginColumnSpec{{Name: "id", Type: "text"}},
		}},
	}
	if err := ValidateSpec(bad); err == nil {
		t.Fatalf("expected validation error for unsafe table/column identifiers")
	}

	escapeHTML := &PluginSpec{
		ID:   "evil-widget",
		Name: "evil",
		UISchema: []UIBlock{{
			Type:  "html_widget",
			Title: "x",
			HTML:  `<script>parent.document.body.innerHTML=''</script>`,
		}},
	}
	if err := ValidateSpec(escapeHTML); err == nil {
		t.Fatalf("expected validation error for parent.document escape in html_widget")
	}

	warnHTML := &PluginSpec{
		ID:   "warn-widget",
		Name: "warn",
		UISchema: []UIBlock{{
			Type:  "html_widget",
			Title: "w",
			HTML:  `<script>eval('1+1')</script>`,
		}},
	}
	rep := ValidateWithReport(warnHTML)
	if len(rep.Errors) > 0 || len(rep.Warnings) == 0 || rep.Score >= 100 {
		t.Fatalf("expected warning & score deduction for eval(), got %+v", rep)
	}
}
