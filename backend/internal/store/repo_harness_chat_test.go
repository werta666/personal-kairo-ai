package store

import "testing"

func TestEffectiveContextUsed(t *testing.T) {
	t.Run("prefers recorded context_used", func(t *testing.T) {
		got := EffectiveContextUsed(ChatTelemetry{
			PromptTokens:     1773877,
			CompletionTokens: 38211,
			ContextUsed:      52000,
			ToolSteps:        37,
		})
		if got != 52000 {
			t.Fatalf("expected 52000, got %d", got)
		}
	})

	t.Run("legacy multi-step falls back to breakdown", func(t *testing.T) {
		got := EffectiveContextUsed(ChatTelemetry{
			PromptTokens:     1773877,
			CompletionTokens: 38211,
			ToolSteps:        37,
			Breakdown: ContextBreakdown{
				System:      468,
				Tools:       1235,
				Skills:      120,
				History:     12970,
				ToolOutputs: 32158,
			},
		})
		if got != 46951 {
			t.Fatalf("expected 46951, got %d", got)
		}
	})

	t.Run("legacy single-turn uses prompt plus completion", func(t *testing.T) {
		got := EffectiveContextUsed(ChatTelemetry{
			PromptTokens:     1200,
			CompletionTokens: 300,
			ToolSteps:        0,
		})
		if got != 1500 {
			t.Fatalf("expected 1500, got %d", got)
		}
	})
}
