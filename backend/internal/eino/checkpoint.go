package eino

import (
	"context"

	"kairo/backend/internal/store"
)

// PGCheckPointStore implements Eino's compose.CheckPointStore backed by PostgreSQL.
type PGCheckPointStore struct {
	store *store.Store
}

func NewPGCheckPointStore(st *store.Store) *PGCheckPointStore {
	return &PGCheckPointStore{store: st}
}

func (p *PGCheckPointStore) Get(ctx context.Context, checkPointID string) ([]byte, bool, error) {
	return p.store.LoadCheckpoint(ctx, checkPointID)
}

func (p *PGCheckPointStore) Set(ctx context.Context, checkPointID string, checkPoint []byte) error {
	return p.store.SaveCheckpoint(ctx, checkPointID, checkPoint)
}
