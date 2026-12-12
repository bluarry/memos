package fileserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/pkg/errors"

	"github.com/usememos/memos/internal/httphandler"
	"github.com/usememos/memos/internal/random"
)

const fnosDirectoryPageSize = 100

// The CLI supplies the catalogue. The mounted scan folder supplies exact image bytes.
type fnosNativePhotos struct {
	remoteRoot string
	mount      string
	uploadDir  string
	command    func(context.Context, *url.URL, ...string) ([]byte, error)
}

type fnosIndexedPhoto struct {
	ID       uint64 `json:"id"`
	Category string `json:"category"`
	FilePath string `json:"filePath"`
}

func configureFnOSNativePhotos() (*fnosNativePhotos, error) {
	mount := os.Getenv("MEMOS_FNOS_PHOTO_MOUNT")
	remoteRoot := strings.TrimRight(os.Getenv("MEMOS_FNOS_PHOTO_ROOT"), "/")
	cli := os.Getenv("MEMOS_FNOS_CLI_PATH")
	uploadDir := os.Getenv("MEMOS_FNOS_UPLOAD_DIR")
	if mount == "" && remoteRoot == "" && cli == "" && uploadDir == "" {
		return nil, nil
	}
	if !filepath.IsAbs(mount) || !filepath.IsAbs(cli) || !validFnOSVolumePath(remoteRoot) {
		return nil, errors.New("native fnOS Photos requires absolute MEMOS_FNOS_CLI_PATH and MEMOS_FNOS_PHOTO_MOUNT paths and a MEMOS_FNOS_PHOTO_ROOT under /volN")
	}
	if _, err := exec.LookPath(cli); err != nil {
		return nil, errors.Wrap(err, "could not find the fnOS CLI executable")
	}
	if dir, err := os.Stat(mount); err != nil || !dir.IsDir() {
		return nil, errors.New("MEMOS_FNOS_PHOTO_MOUNT must be a readable directory")
	}
	if uploadDir != "" && !visibleFnOSPath(uploadDir) {
		return nil, errors.New("MEMOS_FNOS_UPLOAD_DIR must be a visible relative path within the photo mount")
	}
	profile := os.Getenv("MEMOS_FNOS_CLI_PROFILE")
	if profile == "" {
		profile = "memos"
	}
	allowSelfSigned := os.Getenv("MEMOS_FNOS_TLS_INSECURE") == "true"
	native := &fnosNativePhotos{
		remoteRoot: remoteRoot,
		mount:      mount,
		uploadDir:  uploadDir,
		command: func(ctx context.Context, address *url.URL, args ...string) ([]byte, error) {
			return runFnOSPhotos(ctx, cli, profile, address, allowSelfSigned, args...)
		},
	}
	if uploadDir != "" {
		dir, err := native.openUploadDirectory()
		if err != nil {
			return nil, errors.Wrap(err, "could not open MEMOS_FNOS_UPLOAD_DIR within the photo mount")
		}
		dir.Close()
	}
	return native, nil
}

func runFnOSPhotos(ctx context.Context, cli, profile string, address *url.URL, allowSelfSigned bool, args ...string) ([]byte, error) {
	port := address.Port()
	if port == "" {
		port = "443"
	}
	options := []string{"--profile=" + profile, "--host=" + address.Hostname(), "--port=" + port, "--scheme=https"}
	if allowSelfSigned {
		options = append(options, "--tls-insecure")
	}
	options = append(options, "photos")
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, cli, append(options, args...)...)
	command.WaitDelay = time.Second
	stdout, err := command.StdoutPipe()
	if err != nil {
		return nil, fnosUnavailable()
	}
	if err := command.Start(); err != nil {
		return nil, fnosUnavailable()
	}
	data, readErr := io.ReadAll(io.LimitReader(stdout, fnosListingLimit+1))
	if readErr != nil || len(data) > fnosListingLimit {
		cancel()
	}
	if err := command.Wait(); err != nil || readErr != nil || len(data) > fnosListingLimit {
		return nil, fnosUnavailable()
	}
	return data, nil
}

func (n *fnosNativePhotos) list(_ *url.URL, w http.ResponseWriter, r *http.Request) error {
	dir := r.URL.Query().Get("path")
	if dir == "" {
		dir = "."
	} else if !visibleFnOSPath(dir) {
		return invalidFnOSPath()
	}
	var offset int
	if raw := r.URL.Query().Get("offset"); raw != "" {
		var err error
		offset, err = strconv.Atoi(raw)
		if err != nil || offset < 0 {
			return invalidFnOSPath()
		}
	}
	root, err := os.OpenRoot(n.mount)
	if err != nil {
		return fnosUnavailable()
	}
	defer root.Close()
	files, err := fs.ReadDir(root.FS(), dir)
	if err != nil {
		return fnosNotConfigured()
	}
	entries := make([]fnosEntry, 0, fnosDirectoryPageSize+1)
	for _, entry := range files {
		if !visibleFnOSPath(entry.Name()) || (!entry.IsDir() && (!entry.Type().IsRegular() || nativeFnOSImageType(entry.Name()) == "")) {
			continue
		}
		if offset > 0 {
			offset--
			continue
		}
		entries = append(entries, fnosEntry{Name: entry.Name(), Directory: entry.IsDir()})
		if len(entries) > fnosDirectoryPageSize {
			break
		}
	}
	return httphandler.JSON(w, http.StatusOK, entries)
}

func (n *fnosNativePhotos) search(address *url.URL, w http.ResponseWriter, r *http.Request) error {
	keyword := strings.TrimSpace(r.URL.Query().Get("q"))
	if keyword == "" || len(keyword) > 512 {
		return &httphandler.Error{Code: http.StatusBadRequest, Message: "enter a photo search term up to 512 bytes"}
	}
	data, err := n.command(r.Context(), address, "search", "--limit", "200", "--filter", "file_type=photo", "--", keyword)
	if err != nil {
		return err
	}
	var result struct {
		List []fnosIndexedPhoto `json:"list"`
	}
	if json.Unmarshal(data, &result) != nil {
		return fnosUnavailable()
	}
	entries := make([]fnosEntry, 0, len(result.List))
	for _, photo := range result.List {
		relative := n.photoPath(photo)
		if relative != "" {
			entries = append(entries, fnosEntry{Name: path.Base(relative), PhotoID: strconv.FormatUint(photo.ID, 10)})
		}
	}
	return httphandler.JSON(w, http.StatusOK, entries)
}

func (n *fnosNativePhotos) image(address *url.URL, w http.ResponseWriter, r *http.Request) error {
	name := r.URL.Query().Get("path")
	if rawID := r.URL.Query().Get("id"); rawID != "" {
		id, err := strconv.ParseUint(rawID, 10, 64)
		if err != nil || id == 0 || name != "" {
			return invalidFnOSPath()
		}
		data, err := n.command(r.Context(), address, "info", strconv.FormatUint(id, 10))
		if err != nil {
			return err
		}
		var photo fnosIndexedPhoto
		if json.Unmarshal(data, &photo) != nil || photo.ID != id {
			return fnosUnavailable()
		}
		name = n.photoPath(photo)
		if name == "" {
			return fnosNotConfigured()
		}
	}
	contentType := nativeFnOSImageType(name)
	if !visibleFnOSPath(name) || contentType == "" {
		return invalidFnOSPath()
	}
	root, err := os.OpenRoot(n.mount)
	if err != nil {
		return fnosUnavailable()
	}
	defer root.Close()
	stat, err := root.Stat(name)
	if err != nil || !stat.Mode().IsRegular() {
		return fnosNotConfigured()
	}
	if stat.Size() > fnosImageLimit {
		return fnosImageTooLarge()
	}
	file, err := root.Open(name)
	if err != nil {
		return fnosNotConfigured()
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, fnosImageLimit+1))
	if err != nil {
		return fnosUnavailable()
	}
	if len(data) > fnosImageLimit {
		return fnosImageTooLarge()
	}
	if !matchesNativeFnOSImage(data, contentType) {
		return invalidNativeFnOSImage()
	}
	return httphandler.Blob(w, http.StatusOK, contentType, data)
}

func (n *fnosNativePhotos) upload(_ *url.URL, w http.ResponseWriter, r *http.Request) error {
	name := r.URL.Query().Get("name")
	contentType := nativeFnOSImageType(name)
	if !visibleFnOSPath(name) || strings.Contains(name, "/") || len(name) > 220 || contentType == "" {
		return invalidNativeFnOSImage()
	}
	data, err := readFnOSUpload(w, r)
	if err != nil {
		return err
	}
	if !matchesNativeFnOSImage(data, contentType) {
		return invalidNativeFnOSImage()
	}
	dir, err := n.openUploadDirectory()
	if err != nil {
		return fnosUnavailable()
	}
	defer dir.Close()

	name, digest := fnosUploadName(name, data)
	staged := ".memos-upload-" + random.UUID() + ".part"
	file, err := dir.OpenFile(staged, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return fnosUnavailable()
	}
	defer dir.Remove(staged)
	_, err = file.Write(data)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err != nil || closeErr != nil {
		return fnosUnavailable()
	}
	// Publish the complete file without replacing an existing destination.
	if err := dir.Link(staged, name); err != nil {
		if !errors.Is(err, fs.ErrExist) {
			return fnosUnavailable()
		}
		stat, err := dir.Lstat(name)
		if err != nil || !stat.Mode().IsRegular() || stat.Size() != int64(len(data)) {
			return fnosUploadConflict()
		}
		existing, err := dir.Open(name)
		if err != nil {
			return fnosUploadConflict()
		}
		defer existing.Close()
		hash := sha256.New()
		if _, err := io.Copy(hash, io.LimitReader(existing, int64(len(data))+1)); err != nil || !bytes.Equal(hash.Sum(nil), digest[:]) {
			return fnosUploadConflict()
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (n *fnosNativePhotos) openUploadDirectory() (*os.Root, error) {
	root, err := os.OpenRoot(n.mount)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return root.OpenRoot(n.uploadDir)
}

func invalidNativeFnOSImage() error {
	return &httphandler.Error{Code: http.StatusUnsupportedMediaType, Message: "the file does not contain a supported photo"}
}

func (n *fnosNativePhotos) photoPath(photo fnosIndexedPhoto) string {
	name, inside := strings.CutPrefix(photo.FilePath, n.remoteRoot+"/")
	if photo.ID == 0 || photo.Category != "photo" || !inside || !visibleFnOSPath(name) || nativeFnOSImageType(name) == "" {
		return ""
	}
	return name
}

func validFnOSVolumePath(name string) bool {
	volume, subdir, ok := strings.Cut(strings.TrimPrefix(name, "/"), "/")
	if !strings.HasPrefix(name, "/vol") || !ok || !visibleFnOSPath(subdir) {
		return false
	}
	num, err := strconv.ParseUint(strings.TrimPrefix(volume, "vol"), 10, 32)
	return err == nil && num > 0
}

func visibleFnOSPath(name string) bool {
	return validFnOSPath(name) && !strings.HasPrefix(name, ".") && !strings.Contains(name, "/.")
}

func nativeFnOSImageType(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".heic":
		return "image/heic"
	case ".heif":
		return "image/heif"
	case ".avif":
		return "image/avif"
	default:
		return fnosImageType(name)
	}
}

func matchesNativeFnOSImage(data []byte, contentType string) bool {
	if http.DetectContentType(data) == contentType {
		return true
	}
	if len(data) < 16 || string(data[4:8]) != "ftyp" {
		return false
	}
	brand := string(data[8:12])
	switch contentType {
	case "image/avif":
		return brand == "avif" || brand == "avis"
	case "image/heic", "image/heif":
		switch brand {
		case "heic", "heix", "hevc", "hevx", "mif1", "msf1":
			return true
		}
	}
	return false
}
