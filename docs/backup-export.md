# Paperclip: lưu trữ, backup và trích xuất dữ liệu (máy local)

GitHub chỉ giữ **code**. Toàn bộ **dữ liệu** nằm trong `~/.paperclip/`. **Không đẩy thư mục này lên GitHub**, vì trong đó có khoá giải mã secret.

## Dữ liệu nằm ở đâu

| Đường dẫn | Nội dung |
| --- | --- |
| `~/.paperclip/instances/default/db/` | Database Postgres nhúng (cổng 54329): issue, comment, agent, run, chi phí, cấu hình và state của plugin |
| `~/.paperclip/instances/default/secrets/master.key` | Khoá giải mã secret. Mất khoá này thì không đọc lại được bot token, API key… |
| `~/.paperclip/instances/default/data/backups/` | Backup tự động: mỗi 60 phút một file `.sql.gz`, giữ 30 ngày (xem `config.json` → `database.backup`) |
| `~/.paperclip/instances/default/data/storage/`, `run-logs/` | File đính kèm, log các lần agent chạy |
| `~/.paperclip/plugins/` | Plugin đã cài, gồm cả bản vá Telegram |

## Ba script trong `scripts/local-ops/`

### 1. Backup ra ngoài máy, có mã hoá: `offsite-backup.sh`

Script đóng gói các thứ sau rồi mã hoá AES-256 và chép ra thư mục đích:

- bản backup database mới nhất;
- `secrets/` (gồm `master.key`);
- `config.json`;
- bản vá plugin Telegram.

Sau khi chép, script giải mã thử bản vừa tạo để chắc chắn đọc lại được. Mặc định giữ 14 bản mới nhất.

**Thiết lập một lần:**

Bước 1: lưu mật khẩu mã hoá vào macOS Keychain. Lệnh sẽ hỏi mật khẩu; anh tự nhập. **Hãy cất một bản mật khẩu ở nơi an toàn**, vì quên là không giải mã được backup.

```bash
security add-generic-password -a "$USER" -s paperclip-offsite-backup -w
```

Bước 2: khai báo thư mục đích. Chọn ổ ngoài, hoặc thư mục Google Drive / OneDrive / iCloud đã đồng bộ.

```bash
echo 'PAPERCLIP_OFFSITE_DIR="/Volumes/<ổ-ngoài>/paperclip-backup"' > ~/.paperclip/offsite-backup.env
```

**Chạy tay:**

```bash
scripts/local-ops/offsite-backup.sh
```

Thêm `--fresh` để tạo một bản backup mới trước khi đóng gói (server phải đang chạy).

**Chạy tự động** lúc 12:30 và 18:30 mỗi ngày bằng launchd:

File plist là template; lệnh dưới đây (chạy từ thư mục gốc repo) điền đường dẫn của máy anh vào:

```bash
sed -e "s|__REPO_DIR__|$PWD|g" -e "s|__HOME__|$HOME|g" scripts/local-ops/com.paperclip.offsite-backup.plist > ~/Library/LaunchAgents/com.paperclip.offsite-backup.plist
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.paperclip.offsite-backup.plist
```

Log nằm ở `~/.paperclip/instances/default/logs/offsite-backup.log`. Nếu thư mục đích nằm trong `~/Library/CloudStorage/...` mà log báo lỗi quyền truy cập, hãy cấp Full Disk Access cho `/bin/bash` trong System Settings → Privacy & Security.

**Giải mã tay** (khi cần lấy file ra):

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in paperclip-offsite-<thời-gian>.tar.gz.enc | tar -xzf - -C <thư-mục-đích>
```

### 2. Thử khôi phục: `restore-test.ts`

Script khôi phục một bản backup vào **database tạm** (không đụng database thật), dùng đúng hàm `runDatabaseRestore` của repo. Sau đó nó so số dòng 10 bảng chính với database thật, rồi xoá database tạm.

```bash
server/node_modules/.bin/tsx scripts/local-ops/restore-test.ts
```

Lệnh trên thử bản `.sql.gz` mới nhất. Muốn thử một bản backup ngoài máy đã mã hoá thì truyền đường dẫn file:

```bash
server/node_modules/.bin/tsx scripts/local-ops/restore-test.ts /Volumes/<ổ-ngoài>/paperclip-backup/paperclip-offsite-<thời-gian>.tar.gz.enc
```

Nên chạy mỗi tháng một lần với một bản backup ngoài máy. Thêm `--keep` để giữ lại database tạm cho việc kiểm tra.

### 3. Xuất CSV: `export-csv.mjs`

Script đọc database ở chế độ **chỉ đọc**. File CSV là UTF-8 có BOM, mở bằng Excel không bị lỗi tiếng Việt.

```bash
node scripts/local-ops/export-csv.mjs --company FIN
```

Tuỳ chọn: `--since 2026-11-01` để chỉ lấy dữ liệu từ ngày đó, `--out <thư-mục>` để đổi nơi lưu. Mặc định lưu vào `~/Documents/paperclip-exports/<thời-gian>/`.

Các file được tạo: `companies.csv`, `agents.csv`, `projects.csv`, `issues.csv`, `comments.csv`, `runs.csv` (thời gian chạy, model, token), `costs.csv`.

## Khôi phục thật khi mất máy

1. Cài lại Paperclip từ GitHub và chạy `pnpm dev` một lần để tạo instance mới, rồi dừng server.
2. Giải mã bản backup ngoài máy mới nhất (lệnh ở mục 1).
3. Chép `instance/secrets/*` vào `~/.paperclip/instances/default/secrets/`.
4. Khôi phục file `db/*.sql.gz` vào database. Cách an toàn là làm theo `restore-test.ts`: khôi phục vào một database mới bằng `runDatabaseRestore`, rồi trỏ cấu hình sang database đó.
5. Chép lại `plugins/` nếu cần bản vá Telegram.

Lưu ý: chưa diễn tập bước 4 trên một máy mới. `restore-test.ts` mới chứng minh được rằng bản backup khôi phục đầy đủ vào một database trống.
