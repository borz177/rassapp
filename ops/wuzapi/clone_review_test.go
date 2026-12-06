package main

// Copy into an isolated WuzAPI checkout for release verification only. The
// database must be a restored copy on an internal Docker network. This test
// resolves credentials without starting clients or sending WhatsApp requests.
import (
	"context"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/jmoiron/sqlx"
	"go.mau.fi/whatsmeow/store/sqlstore"
)

func TestFinuchetReleaseClone(t *testing.T) {
	dsn := os.Getenv("WUZAPI_RELEASE_CLONE_DSN")
	if dsn == "" {
		t.Skip("requires an isolated restored clone")
	}
	if !strings.Contains(dsn, "host=wuzapi-release-db ") || !strings.Contains(dsn, "dbname=release_clone ") {
		t.Fatal("refusing a database outside the isolated release environment")
	}
	db, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal("cannot connect to isolated clone")
	}
	defer db.Close()
	ctx := context.Background()
	// These fingerprints never leave the process and contain no plaintext keys.
	snapshot := func(query string) []string {
		t.Helper()
		var result []string
		if err := db.Select(&result, query); err != nil {
			t.Fatal("clone snapshot failed")
		}
		return result
	}
	usersSQL := `SELECT md5(id || token || COALESCE(jid,'') || COALESCE(connected::text,'')) FROM users ORDER BY id`
	pinsSQL := `SELECT md5(user_id || device_jid) FROM finuchet_device_pin ORDER BY user_id`
	keysSQL := `SELECT md5(jid || registration_id::text || noise_key::text || identity_key::text || signed_pre_key::text || adv_key::text) FROM whatsmeow_device ORDER BY jid`
	users, pins, keys := snapshot(usersSQL), snapshot(pinsSQL), snapshot(keysSQL)
	var expected int
	if err := db.Get(&expected, `SELECT COUNT(*) FROM users WHERE connected=1`); err != nil || expected == 0 {
		t.Fatal("clone must contain the captured active sessions")
	}
	stores := sqlstore.NewWithDB(db.DB, "postgres", nil)
	if err := stores.Upgrade(ctx); err != nil {
		t.Fatal("device store migration failed")
	}
	if err := initializeSchema(db); err != nil {
		t.Fatal("application migration failed")
	}
	previous := container
	container = stores
	defer func() { container = previous }()
	s := &server{db: db}
	var ids []string
	if err := db.Select(&ids, `SELECT id FROM users WHERE connected=1 ORDER BY id`); err != nil {
		t.Fatal("cannot read captured active sessions")
	}
	for i, id := range ids {
		var exact string
		if err := db.Get(&exact, db.Rebind(`SELECT device_jid FROM finuchet_device_pin WHERE user_id=?`), id); err != nil || exact == "" {
			t.Fatalf("session %d has no captured device ownership", i+1)
		}
		device, err := s.resolveDeviceStore(ctx, id)
		if err != nil || device == nil || device.ID == nil || device.ID.String() != exact {
			t.Fatalf("session %d did not recover its original device", i+1)
		}
		var persisted string
		if err := db.Get(&persisted, db.Rebind(`SELECT device_jid FROM users WHERE id=?`), id); err != nil || persisted != exact {
			t.Fatalf("session %d ownership was not persisted", i+1)
		}
	}
	for name, pair := range map[string][2][]string{
		"users and tokens": {users, snapshot(usersSQL)},
		"legacy ownership": {pins, snapshot(pinsSQL)},
		"device keys":      {keys, snapshot(keysSQL)},
	} {
		if !reflect.DeepEqual(pair[0], pair[1]) {
			t.Fatal(fmt.Sprintf("%s changed in the clone", name))
		}
	}
	if len(ids) != expected {
		t.Fatal("active session count changed")
	}
	t.Logf("Recovered %d original devices; %d users, legacy pins and cryptographic keys preserved", expected, len(users))
}
