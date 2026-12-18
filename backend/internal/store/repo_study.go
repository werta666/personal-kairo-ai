package store

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func normalizeStudyTopic(t *StudyTopic) {
	if t.ID == uuid.Nil {
		t.ID = uuid.New()
	}
	t.Title = strings.TrimSpace(t.Title)
	switch t.Mode {
	case "exam", "self", "mixed":
	default:
		t.Mode = "mixed"
	}
	if t.DocIDs == nil {
		t.DocIDs = []string{}
	}
	if t.KnowledgeTree == nil {
		t.KnowledgeTree = []StudyNode{}
	}
}

func scanStudyTopic(row pgx.Row) (*StudyTopic, error) {
	var t StudyTopic
	var docRaw, treeRaw []byte
	err := row.Scan(&t.ID, &t.Title, &t.Mode, &t.ScopeText, &docRaw, &treeRaw, &t.CreatedAt, &t.UpdatedAt)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(docRaw, &t.DocIDs)
	_ = json.Unmarshal(treeRaw, &t.KnowledgeTree)
	if t.DocIDs == nil {
		t.DocIDs = []string{}
	}
	if t.KnowledgeTree == nil {
		t.KnowledgeTree = []StudyNode{}
	}
	return &t, nil
}

func (s *Store) CreateStudyTopic(ctx context.Context, t *StudyTopic) error {
	normalizeStudyTopic(t)
	docJSON, _ := json.Marshal(t.DocIDs)
	treeJSON, _ := json.Marshal(t.KnowledgeTree)
	return s.Pool.QueryRow(ctx, `
		INSERT INTO study_topics (id, title, mode, scope_text, doc_ids, knowledge_tree)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
		RETURNING created_at, updated_at
	`, t.ID, t.Title, t.Mode, t.ScopeText, string(docJSON), string(treeJSON)).Scan(&t.CreatedAt, &t.UpdatedAt)
}

func (s *Store) UpdateStudyTopic(ctx context.Context, t *StudyTopic) error {
	normalizeStudyTopic(t)
	docJSON, _ := json.Marshal(t.DocIDs)
	treeJSON, _ := json.Marshal(t.KnowledgeTree)
	return s.Pool.QueryRow(ctx, `
		UPDATE study_topics SET
			title = $2, mode = $3, scope_text = $4,
			doc_ids = $5::jsonb, knowledge_tree = $6::jsonb, updated_at = now()
		WHERE id = $1
		RETURNING updated_at
	`, t.ID, t.Title, t.Mode, t.ScopeText, string(docJSON), string(treeJSON)).Scan(&t.UpdatedAt)
}

func (s *Store) GetStudyTopic(ctx context.Context, id uuid.UUID) (*StudyTopic, error) {
	return scanStudyTopic(s.Pool.QueryRow(ctx, `
		SELECT id, title, mode, scope_text, doc_ids, knowledge_tree, created_at, updated_at
		FROM study_topics WHERE id = $1
	`, id))
}

func (s *Store) ListStudyTopics(ctx context.Context) ([]StudyTopic, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT id, title, mode, scope_text, doc_ids, knowledge_tree, created_at, updated_at
		FROM study_topics ORDER BY updated_at DESC, created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StudyTopic{}
	for rows.Next() {
		t, err := scanStudyTopic(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *t)
	}
	return out, rows.Err()
}

func (s *Store) DeleteStudyTopic(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM study_topics WHERE id = $1`, id)
	return err
}

func scanStudyQuestion(row pgx.Row) (*StudyQuestion, error) {
	var q StudyQuestion
	var optRaw []byte
	err := row.Scan(
		&q.ID, &q.TopicID, &q.NodeKey, &q.QType, &q.BloomLevel, &q.IsPretest,
		&q.Prompt, &optRaw, &q.Answer, &q.Rubric, &q.Explanation, &q.SourceRef,
		&q.UserAnswer, &q.Confidence, &q.Status, &q.Score, &q.ErrorType, &q.ErrorAnalysis,
		&q.AttemptCount, &q.ParentQuestionID, &q.CreatedAt, &q.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(optRaw, &q.Options)
	if q.Options == nil {
		q.Options = []string{}
	}
	return &q, nil
}

const studyQuestionCols = `id, topic_id, node_key, q_type, bloom_level, is_pretest,
	prompt, options, answer, rubric, explanation, source_ref,
	user_answer, confidence, status, score, error_type, error_analysis,
	attempt_count, parent_question_id, created_at, updated_at`

func (s *Store) CreateStudyQuestions(ctx context.Context, qs []StudyQuestion) error {
	for i := range qs {
		q := &qs[i]
		if q.ID == uuid.Nil {
			q.ID = uuid.New()
		}
		if q.BloomLevel < 1 || q.BloomLevel > 4 {
			q.BloomLevel = 2
		}
		if q.Status == "" {
			q.Status = "unanswered"
		}
		if q.Options == nil {
			q.Options = []string{}
		}
		optJSON, _ := json.Marshal(q.Options)
		if err := s.Pool.QueryRow(ctx, `
			INSERT INTO study_questions (
				id, topic_id, node_key, q_type, bloom_level, is_pretest,
				prompt, options, answer, rubric, explanation, source_ref,
				user_answer, confidence, status, score, error_type, error_analysis,
				attempt_count, parent_question_id
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
			RETURNING created_at, updated_at
		`, q.ID, q.TopicID, q.NodeKey, q.QType, q.BloomLevel, q.IsPretest,
			q.Prompt, string(optJSON), q.Answer, q.Rubric, q.Explanation, q.SourceRef,
			q.UserAnswer, q.Confidence, q.Status, q.Score, q.ErrorType, q.ErrorAnalysis,
			q.AttemptCount, q.ParentQuestionID,
		).Scan(&q.CreatedAt, &q.UpdatedAt); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) GetStudyQuestion(ctx context.Context, id uuid.UUID) (*StudyQuestion, error) {
	return scanStudyQuestion(s.Pool.QueryRow(ctx, `SELECT `+studyQuestionCols+` FROM study_questions WHERE id = $1`, id))
}

func (s *Store) ListStudyQuestions(ctx context.Context, topicID uuid.UUID, statusFilter, nodeKey string) ([]StudyQuestion, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT `+studyQuestionCols+`
		FROM study_questions
		WHERE topic_id = $1
		  AND ($2 = '' OR status = $2)
		  AND ($3 = '' OR node_key = $3)
		ORDER BY created_at DESC
	`, topicID, strings.TrimSpace(statusFilter), strings.TrimSpace(nodeKey))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StudyQuestion{}
	for rows.Next() {
		q, err := scanStudyQuestion(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *q)
	}
	return out, rows.Err()
}

func (s *Store) UpdateStudyQuestionAttempt(ctx context.Context, q *StudyQuestion) error {
	return s.Pool.QueryRow(ctx, `
		UPDATE study_questions SET
			user_answer = $2, confidence = $3, status = $4, score = $5,
			error_type = $6, error_analysis = $7, attempt_count = $8, updated_at = now()
		WHERE id = $1
		RETURNING updated_at
	`, q.ID, q.UserAnswer, q.Confidence, q.Status, q.Score, q.ErrorType, q.ErrorAnalysis, q.AttemptCount).Scan(&q.UpdatedAt)
}

func (s *Store) DeleteStudyQuestion(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM study_questions WHERE id = $1`, id)
	return err
}

func scanStudyProbe(row pgx.Row) (*StudyProbe, error) {
	var p StudyProbe
	var msgRaw []byte
	err := row.Scan(&p.ID, &p.TopicID, &p.QuestionID, &p.NodeKey, &p.Style, &msgRaw, &p.Passed, &p.Feedback, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(msgRaw, &p.Messages)
	if p.Messages == nil {
		p.Messages = []StudyProbeMessage{}
	}
	return &p, nil
}

func (s *Store) CreateStudyProbe(ctx context.Context, p *StudyProbe) error {
	if p.ID == uuid.Nil {
		p.ID = uuid.New()
	}
	if p.Messages == nil {
		p.Messages = []StudyProbeMessage{}
	}
	msgJSON, _ := json.Marshal(p.Messages)
	return s.Pool.QueryRow(ctx, `
		INSERT INTO study_probes (id, topic_id, question_id, node_key, style, messages, passed, feedback)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
		RETURNING created_at, updated_at
	`, p.ID, p.TopicID, p.QuestionID, p.NodeKey, p.Style, string(msgJSON), p.Passed, p.Feedback).Scan(&p.CreatedAt, &p.UpdatedAt)
}

func (s *Store) GetStudyProbe(ctx context.Context, id uuid.UUID) (*StudyProbe, error) {
	return scanStudyProbe(s.Pool.QueryRow(ctx, `
		SELECT id, topic_id, question_id, node_key, style, messages, passed, feedback, created_at, updated_at
		FROM study_probes WHERE id = $1
	`, id))
}

func (s *Store) ListStudyProbes(ctx context.Context, topicID uuid.UUID, questionID *uuid.UUID) ([]StudyProbe, error) {
	var qArg any
	if questionID != nil && *questionID != uuid.Nil {
		qArg = *questionID
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT id, topic_id, question_id, node_key, style, messages, passed, feedback, created_at, updated_at
		FROM study_probes
		WHERE topic_id = $1 AND ($2::uuid IS NULL OR question_id = $2::uuid)
		ORDER BY updated_at DESC
	`, topicID, qArg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StudyProbe{}
	for rows.Next() {
		p, err := scanStudyProbe(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

func (s *Store) UpdateStudyProbe(ctx context.Context, p *StudyProbe) error {
	if p.Messages == nil {
		p.Messages = []StudyProbeMessage{}
	}
	msgJSON, _ := json.Marshal(p.Messages)
	return s.Pool.QueryRow(ctx, `
		UPDATE study_probes SET messages = $2::jsonb, passed = $3, feedback = $4, updated_at = now()
		WHERE id = $1
		RETURNING updated_at
	`, p.ID, string(msgJSON), p.Passed, p.Feedback).Scan(&p.UpdatedAt)
}

func scanStudyCard(row pgx.Row) (*StudyCard, error) {
	var c StudyCard
	err := row.Scan(
		&c.ID, &c.TopicID, &c.NodeKey, &c.CardType, &c.Front, &c.Back, &c.Hint, &c.SourceRef,
		&c.EaseFactor, &c.IntervalDays, &c.Repetitions, &c.Lapses, &c.DueAt, &c.LastReviewedAt, &c.CreatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (s *Store) CreateStudyCards(ctx context.Context, cards []StudyCard) error {
	now := time.Now().UTC()
	for i := range cards {
		c := &cards[i]
		if c.ID == uuid.Nil {
			c.ID = uuid.New()
		}
		if c.CardType == "" {
			c.CardType = "qa"
		}
		if c.EaseFactor <= 0 {
			c.EaseFactor = 2.5
		}
		if c.DueAt.IsZero() {
			c.DueAt = now
		}
		if err := s.Pool.QueryRow(ctx, `
			INSERT INTO study_cards (
				id, topic_id, node_key, card_type, front, back, hint, source_ref,
				ease_factor, interval_days, repetitions, lapses, due_at, last_reviewed_at
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
			RETURNING created_at
		`, c.ID, c.TopicID, c.NodeKey, c.CardType, c.Front, c.Back, c.Hint, c.SourceRef,
			c.EaseFactor, c.IntervalDays, c.Repetitions, c.Lapses, c.DueAt, c.LastReviewedAt,
		).Scan(&c.CreatedAt); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) GetStudyCard(ctx context.Context, id uuid.UUID) (*StudyCard, error) {
	return scanStudyCard(s.Pool.QueryRow(ctx, `
		SELECT id, topic_id, node_key, card_type, front, back, hint, source_ref,
		       ease_factor, interval_days, repetitions, lapses, due_at, last_reviewed_at, created_at
		FROM study_cards WHERE id = $1
	`, id))
}

func (s *Store) ListStudyCards(ctx context.Context, topicID uuid.UUID, dueOnly bool) ([]StudyCard, error) {
	q := `
		SELECT id, topic_id, node_key, card_type, front, back, hint, source_ref,
		       ease_factor, interval_days, repetitions, lapses, due_at, last_reviewed_at, created_at
		FROM study_cards
		WHERE topic_id = $1`
	if dueOnly {
		q += ` AND due_at <= now()`
	}
	q += ` ORDER BY due_at ASC, created_at DESC`
	rows, err := s.Pool.Query(ctx, q, topicID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StudyCard{}
	for rows.Next() {
		c, err := scanStudyCard(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *c)
	}
	return out, rows.Err()
}

func (s *Store) UpdateStudyCard(ctx context.Context, c *StudyCard) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE study_cards SET
			ease_factor = $2, interval_days = $3, repetitions = $4, lapses = $5,
			due_at = $6, last_reviewed_at = $7
		WHERE id = $1
	`, c.ID, c.EaseFactor, c.IntervalDays, c.Repetitions, c.Lapses, c.DueAt, c.LastReviewedAt)
	return err
}

func (s *Store) DeleteStudyCard(ctx context.Context, id uuid.UUID) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM study_cards WHERE id = $1`, id)
	return err
}
