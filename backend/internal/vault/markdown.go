package vault

import (
	"encoding/json"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

var (
	wikiLinkRe  = regexp.MustCompile(`\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]`)
	inlineTagRe = regexp.MustCompile(`(?:^|[\s(])#([A-Za-z0-9_\-\x{4e00}-\x{9fff}]+)`)
)

// ParsedMarkdown captures frontmatter, tags, [[WikiLinks]], and body excerpt.
type ParsedMarkdown struct {
	FrontmatterJSON json.RawMessage
	Tags            []string
	WikiLinks       []string
	Body            string
	Excerpt         string
}

func ParseMarkdown(raw string) ParsedMarkdown {
	out := ParsedMarkdown{
		FrontmatterJSON: []byte("{}"),
		Body:            raw,
	}

	tagSet := map[string]struct{}{}
	norm := strings.ReplaceAll(raw, "\r\n", "\n")

	if strings.HasPrefix(norm, "---\n") {
		if end := strings.Index(norm[4:], "\n---"); end >= 0 {
			fmText := norm[4 : 4+end]
			rest := norm[4+end+4:]
			out.Body = strings.TrimPrefix(rest, "\n")

			var fmMap map[string]any
			if err := yaml.Unmarshal([]byte(fmText), &fmMap); err == nil && fmMap != nil {
				if b, err := json.Marshal(fmMap); err == nil {
					out.FrontmatterJSON = b
				}
				if rawTags, ok := fmMap["tags"]; ok {
					switch v := rawTags.(type) {
					case []any:
						for _, item := range v {
							if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
								tagSet[strings.TrimPrefix(strings.TrimSpace(s), "#")] = struct{}{}
							}
						}
					case string:
						for _, part := range strings.Split(v, ",") {
							if s := strings.TrimSpace(part); s != "" {
								tagSet[strings.TrimPrefix(s, "#")] = struct{}{}
							}
						}
					}
				}
			}
		}
	}

	for _, m := range inlineTagRe.FindAllStringSubmatch(out.Body, -1) {
		if len(m) > 1 && m[1] != "" {
			tagSet[m[1]] = struct{}{}
		}
	}
	for t := range tagSet {
		out.Tags = append(out.Tags, t)
	}

	linkSet := map[string]struct{}{}
	for _, m := range wikiLinkRe.FindAllStringSubmatch(out.Body, -1) {
		if len(m) > 1 {
			target := strings.TrimSpace(m[1])
			if target != "" {
				if _, ok := linkSet[target]; !ok {
					linkSet[target] = struct{}{}
					out.WikiLinks = append(out.WikiLinks, target)
				}
			}
		}
	}

	out.Excerpt = buildExcerpt(out.Body, 220)
	return out
}

func buildExcerpt(body string, maxRunes int) string {
	lines := strings.Split(body, "\n")
	var clean []string
	for _, l := range lines {
		s := strings.TrimSpace(l)
		if s == "" || strings.HasPrefix(s, "#") || strings.HasPrefix(s, "---") {
			continue
		}
		clean = append(clean, s)
		if len(clean) >= 3 {
			break
		}
	}
	joined := strings.Join(clean, " ")
	runes := []rune(joined)
	if len(runes) > maxRunes {
		return string(runes[:maxRunes]) + "..."
	}
	return joined
}
