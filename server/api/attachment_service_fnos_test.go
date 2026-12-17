package api

import (
	"testing"

	"github.com/stretchr/testify/require"

	storepb "github.com/usememos/memos/proto/gen/store"
)

// fnOS is one storage among the others: only a default storage of that type
// sends uploads to the gateway, so enabling the gateway never silently takes
// over Local, Database or S3 attachments.
func TestFnOSStorageSelection(t *testing.T) {
	fnos := &storepb.Storage{Id: "fnos", Name: "fnOS NAS", Type: storepb.StorageType_STORAGE_TYPE_FNOS}
	local := &storepb.Storage{Id: "local", Name: "Local", Type: storepb.StorageType_STORAGE_TYPE_LOCAL}
	s3 := &storepb.Storage{Id: "s3-a", Type: storepb.StorageType_STORAGE_TYPE_S3}

	for _, tc := range []struct {
		name    string
		setting *storepb.InstanceStorageSetting
		want    bool
	}{
		{name: "no setting", setting: nil, want: false},
		{name: "local default", setting: &storepb.InstanceStorageSetting{Storages: []*storepb.Storage{local}, DefaultStorageId: "local"}, want: false},
		{name: "s3 default", setting: &storepb.InstanceStorageSetting{Storages: []*storepb.Storage{s3}, DefaultStorageId: "s3-a"}, want: false},
		{name: "fnos default", setting: &storepb.InstanceStorageSetting{Storages: []*storepb.Storage{fnos, local}, DefaultStorageId: "fnos"}, want: true},
		{name: "fnos configured but not default", setting: &storepb.InstanceStorageSetting{Storages: []*storepb.Storage{local, fnos}, DefaultStorageId: "local"}, want: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, fnosStorage(tc.setting))
		})
	}
}
