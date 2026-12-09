---
title: Chuẩn Code Graph cho AI Agent (GitLab CI + Graphify + Paperclip)
summary: Mô hình chuẩn để mọi project tự sinh code graph khi merge lên GitLab, kéo về máy chạy Paperclip và cho các agent SDLC đọc code mới nhất với ít token — không đổi flow git, không dùng AgentMemory.
---

# Chuẩn Code Graph cho AI Agent

Tài liệu này mô tả **mô hình chuẩn** để một project bất kỳ (một repo hoặc nhiều repo/submodule) có:

1. **Code graph tự sinh** mỗi khi code được merge lên GitLab, chạy kèm pipeline build.
2. **Agent Paperclip** (BA → Architect → Tech Lead → Developer → QC → DevOps) tra cứu kiến trúc, luồng gọi và
   phạm vi ảnh hưởng qua graph thay vì đọc tràn lan source.
3. **Không thay đổi flow git hiện tại** và **không dùng AgentMemory**.

> Áp dụng lần đầu cho `ai-workspace` (7 service submodule). Các lệnh trong tài liệu đã chạy thử với
> `graphify 0.9.111` trên máy local; mục [Hạn chế](#11-han-che-va-cac-diem-chua-kiem-chung) liệt kê những gì chưa kiểm chứng.

---

## 1. Lợi ích

| Lợi ích | Cụ thể |
| :--- | :--- |
| **Giảm token** | `graphify query` trả subgraph có giới hạn token (mặc định 2000). Agent chỉ mở đúng file + dòng graph chỉ ra. |
| **Ngữ cảnh luôn mới** | Graph được dựng lại sau mỗi lần merge `uat`/`main`; agent chạy `graphify update .` trên nhánh đang làm. |
| **Mọi agent cùng một phiên bản** | Graph gắn với commit SHA — BA, Architect, Dev, QC cùng nhìn một bản code. |
| **Phân tích ảnh hưởng** | `graphify affected` / `graphify path` cho biết sửa X kéo theo gì, kể cả xuyên repo sau khi gộp graph. |
| **Truy vết** | Mỗi graph có `BUILD_INFO.json` (repo, SHA, nhánh, thời điểm) → biết agent đã dựa trên commit nào. |
| **An toàn** | Chỉ trích xuất AST (tree-sitter) — không gửi source ra LLM ngoài, tôn trọng `.gitignore` (bỏ `.env`). |
| **Không đụng flow git** | Không commit/tag ngược, không git hook, job song song và không bao giờ chặn build. |

---

## 2. Kiến trúc tổng thể

```
Developer / Agent mở MR ──► review tay ──► merge vào uat|main
                                                │ push
                                                ▼
GitLab CI của từng repo (stage build sẵn có, needs: [], allow_failure)
  job code-graph:  graphify extract --code-only → cluster → wiki
                   → Package Registry  code-graph/<sha>/…  +  code-graph/<branch>-latest/…
                                                │
                                                ▼  (kéo về theo lịch, chỉ khi SHA đổi)
Máy chạy Paperclip (127.0.0.1:3100, không mở ra ngoài)
  cron: pull-graph.sh → <repo>/graphify-out/  →  gộp → <workspace>/graphify-out/  (đa repo)
                                                │
                                                ▼
Agent Paperclip + skill "code-graph"
  graphify update . → query / path / explain / affected → đọc đúng file:dòng
  quyết định  → docs/<loại>/<KEY>.md (đi qua MR như code)
  bài học     → graphify save-result / reflect → LESSONS.md
```

**Vì sao không webhook từ GitLab vào Paperclip?** Paperclip chạy chế độ `local_trusted`, bind `127.0.0.1`.
Mở ra ngoài chỉ để nhận webhook là đổi mô hình bảo mật — không đáng. Máy local tự kéo graph theo lịch là đủ.

---

## 3. Nguyên tắc bắt buộc

1. **Không commit graph vào git.** `graphify-out/` luôn nằm trong `.gitignore`. Graph đổi mỗi commit → làm bẩn diff MR và gây conflict.
2. **Chỉ AST: `--code-only` và `--no-label`.** Không có API key LLM trong CI, không gửi code ra ngoài, kết quả tất định.
3. **Ghim phiên bản** `GRAPHIFY_VERSION`. Đổi phiên bản graphify có thể đổi cách đặt id node → nâng cấp có chủ đích.
4. **Job graph không bao giờ chặn build/deploy**: `needs: []`, `allow_failure: true`, chỉ chạy sau merge.
5. **Không `graphify hook install`** trên máy dev/agent — cài git hook là thay đổi flow git.
6. **Không mở `graph.json` thô vào context LLM.** Chỉ dùng CLI (`query`, `path`, `explain`, `affected`) hoặc `GRAPH_REPORT.md` / `wiki/`.
7. **Chuỗi literal → grep**, không tra graph: mã quyền, URL API, text UI, env key, cache/queue key, JSON/YAML/SQL/Markdown.

---

## 4. Định dạng đầu ra

| File | Dành cho | Ghi chú |
| :--- | :--- | :--- |
| `graph.json` | CLI graphify (agent truy vấn) | Không đọc thô. `source_file` là đường dẫn tương đối → dùng được trên máy khác. |
| `GRAPH_REPORT.md` | Agent/người xem tổng quan | God nodes, cộng đồng module. Đọc đầu tiên khi làm quen repo. |
| `wiki/index.md` + `wiki/*.md` | Agent đọc dạng markdown | Một bài cho mỗi cộng đồng/hub; `index.md` là điểm vào. |
| `BUILD_INFO.json` | Script kéo graph, truy vết | `repo`, `sha`, `branch`, `graphify`, `built_at`. |

Tham khảo kích thước thực tế (`--code-only`): `ai-service` 39 file → 604 node, 1.239 cạnh, ~2 giây;
`ai-object-detection` → 2.495 node, 6.125 cạnh.

---

## 5. Pipeline GitLab CI

### 5.1. Thêm vào mỗi repo (2 thay đổi, không sửa job cũ)

**a) Một dòng `include` trong `.gitlab-ci.yml` hiện có:**

```yaml
include:
  # ... các include đang có giữ nguyên ...
  - local: '.gitlab-ci/code-graph.yml'
```

**b) File mới `.gitlab-ci/code-graph.yml`:**

```yaml
# Code graph cho AI agent — xem chuẩn: paperclip/docs/code-graph-pipeline-standard.md
# Chạy SAU merge (push vào uat|main), song song với build, không bao giờ chặn pipeline.
code-graph:
  stage: build                 # dùng stage có sẵn → không sửa danh sách `stages`
  needs: []                    # chạy ngay, không chờ job khác
  allow_failure: true          # graph lỗi thì pipeline vẫn xanh
  interruptible: true
  resource_group: code-graph-$CI_COMMIT_BRANCH   # 2 pipeline liên tiếp không ghi đè lẫn nhau
  image: python:3.12-slim
  tags: [<runner-tag>]         # tag của runner mà job hiện có của project đang chạy (xem trang Jobs);
                               # khai báo tường minh để job không treo "pending" khi không có runner untagged
  variables:
    GRAPHIFY_VERSION: "0.9.111"
    GIT_DEPTH: "1"
    GIT_SUBMODULE_STRATEGY: none
    PKG: "$CI_API_V4_URL/projects/$CI_PROJECT_ID/packages/generic/code-graph"
  cache:
    key: graphify-$CI_PROJECT_NAME
    paths: [graphify-out/cache/]                 # AST cache → lần sau chỉ trích file đổi
  script:
    - apt-get update -qq && apt-get install -y -qq curl >/dev/null
    - pip install -q "graphifyy==${GRAPHIFY_VERSION}"
    - graphify extract . --code-only
    - graphify cluster-only . --no-viz --no-label
    - graphify export wiki --graph graphify-out/graph.json
    - |
      cat > graphify-out/BUILD_INFO.json <<EOF
      {"repo":"$CI_PROJECT_PATH","sha":"$CI_COMMIT_SHA","branch":"$CI_COMMIT_BRANCH","graphify":"$GRAPHIFY_VERSION","built_at":"$(date -u +%FT%TZ)"}
      EOF
    - tar czf graph.tgz -C graphify-out graph.json GRAPH_REPORT.md wiki BUILD_INFO.json
    - |
      for v in "$CI_COMMIT_SHA" "${CI_COMMIT_BRANCH}-latest"; do
        for f in graph.tgz graphify-out/BUILD_INFO.json; do
          curl -sSf -H "JOB-TOKEN: $CI_JOB_TOKEN" --upload-file "$f" "$PKG/$v/$(basename "$f")"
        done
      done
  artifacts:
    paths: [graph.tgz]
    expire_in: 7 days
  rules:
    - if: '$CI_COMMIT_BRANCH =~ /^(uat|main)$/ && $CI_PIPELINE_SOURCE == "push"'
    - when: never
```

### 5.2. Vì sao không ảnh hưởng flow git

| Điểm | Cách đảm bảo |
| :--- | :--- |
| Lịch sử git, diff MR, submodule pointer | Không có commit/tag/push nào từ CI. Kết quả chỉ nằm ở Package Registry. |
| Pipeline MR, pipeline tag phát hành | `rules` chỉ khớp `push` vào `uat`/`main` → MR và tag `v*` không có job này. |
| Thời gian và kết quả build | `needs: []` chạy song song; `allow_failure: true` không làm đỏ pipeline. |
| Danh sách `stages`, template `devops/ci-templates` | Không sửa. Job dùng stage `build` sẵn có. |
| Máy dev | Không cài git hook. |
| Gỡ bỏ | Xoá dòng `include` (và file `.gitlab-ci/code-graph.yml`). |

### 5.3. Cấu hình GitLab cần làm một lần cho mỗi project

- **Package Registry** bật (Settings → General → Visibility → Packages).
- **Dọn bản cũ**: mỗi lần ghi `*-latest` thêm một file mới trong cùng version. Đặt cleanup policy cho package
  hoặc định kỳ xoá các version `<sha>` cũ (giữ ~30 bản gần nhất).
- **Token đọc cho máy Paperclip**: Personal/Group/Project Access Token scope `read_api`, quyền tối thiểu Reporter.

### 5.4. Tuỳ chọn: gói toàn văn source cho LLM (Repomix)

Graph chỉ chứa cấu trúc (class, hàm, quan hệ, file:dòng) — **không chứa thân hàm**. Nếu cần agent/LLM đọc code của
repo **không có checkout local**, thêm job đóng gói source. *Chưa chạy thử — ghim version sau khi thử.*

```yaml
code-pack:
  extends: code-graph          # dùng lại needs/allow_failure/rules/resource_group
  image: node:24-alpine
  cache: {}
  artifacts: { paths: [source.tgz], expire_in: 7 days }
  variables:
    REPOMIX_VERSION: "x.y.z"
    IGNORE: "secrets/**,storage/**,vendor/**,dist/**,**/*.lock,package-lock.json"
  script:
    - apk add -q curl
    - npx -y repomix@$REPOMIX_VERSION --style xml --ignore "$IGNORE" -o source-full.xml
    - npx -y repomix@$REPOMIX_VERSION --style xml --compress --ignore "$IGNORE" -o source-compressed.xml
    - tar czf source.tgz source-full.xml source-compressed.xml
    - |
      for v in "$CI_COMMIT_SHA" "${CI_COMMIT_BRANCH}-latest"; do
        curl -sSf -H "JOB-TOKEN: $CI_JOB_TOKEN" --upload-file source.tgz "$PKG/$v/source.tgz"
      done
```

Repomix có quét secret (Secretlint) nhưng **vẫn phải loại tường minh** thư mục `secrets/`, `storage/`, dữ liệu mẫu.

---

## 6. Phía máy chạy Paperclip

### 6.1. Quan hệ giữa graph CI và graph local

| Tình huống | Dùng gì |
| :--- | :--- |
| Repo **đã checkout** và agent đang sửa code | `graphify update .` (AST, vài giây) — phản ánh cả thay đổi chưa merge. Graph CI chỉ là bản nền. |
| Repo **không checkout** (service khác, repo của team khác) | Graph kéo từ Package Registry. |
| Câu hỏi **xuyên repo** (portal gọi backend, service A dùng thư viện B) | Graph gộp ở thư mục workspace (mục 6.3). |

### 6.2. File cấu hình danh sách repo

Đặt `code-graph.repos` ở gốc workspace của project (mỗi dòng: thư mục local + project path trên GitLab):

```text
# <thư mục local, tương đối với file này>   <project path GitLab>
services/backend-core          fv-ai/ai-backend-core
services/admin-portal          fv-ai/ai-admin-portal
services/ai-service            fv-ai/ai-service
```

Project một repo: một dòng `.  <group>/<repo>`.

### 6.3. Script `pull-graph.sh`

Kéo graph mới nhất về `<repo>/graphify-out/` (chỉ khi SHA đổi), rồi gộp thành graph workspace nếu có nhiều repo.

```bash
#!/usr/bin/env bash
# pull-graph.sh — kéo code graph mới nhất từ GitLab Package Registry.
# Dùng: pull-graph.sh [đường-dẫn/code-graph.repos]
# Env:  GITLAB_API (vd https://gitlab.company.vn/api/v4), CODE_GRAPH_BRANCH (mặc định uat),
#       GITLAB_TOKEN (nếu không có sẽ đọc từ macOS Keychain, service "gitlab-code-graph").
set -euo pipefail

CONF="${1:-code-graph.repos}"
BRANCH="${CODE_GRAPH_BRANCH:-uat}"
: "${GITLAB_API:?Thiếu GITLAB_API, vd https://gitlab.company.vn/api/v4}"
TOKEN="${GITLAB_TOKEN:-$(security find-generic-password -s gitlab-code-graph -w 2>/dev/null || true)}"
[ -n "$TOKEN" ] || { echo "Thiếu token: đặt GITLAB_TOKEN hoặc lưu vào Keychain (mục 6.4)" >&2; exit 1; }
[ -f "$CONF" ] || { echo "Không thấy $CONF" >&2; exit 1; }

ROOT="$(cd "$(dirname "$CONF")" && pwd)"
json_sha() { python3 -c 'import sys,json; print(json.load(sys.stdin)["sha"])'; }
urlenc()   { python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$1"; }

changed=0; graphs=()
while read -r dir project _; do
  [[ -z "${dir:-}" || "$dir" == \#* ]] && continue
  out="$ROOT/$dir/graphify-out"
  base="$GITLAB_API/projects/$(urlenc "$project")/packages/generic/code-graph/${BRANCH}-latest"

  if ! remote_sha=$(curl -sSf -H "PRIVATE-TOKEN: $TOKEN" "$base/BUILD_INFO.json" | json_sha); then
    echo "[$dir] bỏ qua: chưa có graph trên GitLab (hoặc token thiếu quyền)"
  else
    local_sha=$(json_sha 2>/dev/null < "$out/BUILD_INFO.json" || echo none)
    if [ "$remote_sha" = "$local_sha" ]; then
      echo "[$dir] đã mới nhất (${remote_sha:0:8})"
    else
      tmp=$(mktemp -d)
      curl -sSf -H "PRIVATE-TOKEN: $TOKEN" "$base/graph.tgz" -o "$tmp/graph.tgz"
      mkdir -p "$out" && rm -rf "$out/wiki"
      tar xzf "$tmp/graph.tgz" -C "$out" && rm -rf "$tmp"
      echo "[$dir] cập nhật -> ${remote_sha:0:8}"; changed=1
    fi
  fi
  [ -f "$out/graph.json" ] && graphs+=("$out/graph.json")
done < "$CONF"

# Gộp graph xuyên repo (chỉ khi có >1 repo và có thay đổi). Node id được gắn tiền tố
# theo tên thư mục repo, vd "ai-service::app_services_asr_service_asrservice".
if [ "${#graphs[@]}" -gt 1 ] && { [ "$changed" = 1 ] || [ ! -f "$ROOT/graphify-out/graph.json" ]; }; then
  mkdir -p "$ROOT/graphify-out"
  graphify merge-graphs "${graphs[@]}" --out "$ROOT/graphify-out/graph.json"
  ( cd "$ROOT" && graphify cluster-only . --no-viz --no-label \
      && graphify export wiki --graph graphify-out/graph.json )
  echo "[workspace] đã gộp ${#graphs[@]} graph -> $ROOT/graphify-out/graph.json"
fi
```

Đặt script trong repo workspace của project (vd `scripts/pull-graph.sh`), `chmod +x`.

### 6.4. Lưu token và chạy theo lịch

Lưu token vào Keychain (lệnh tự hỏi giá trị, không để token trong lịch sử shell):

```bash
security add-generic-password -a "$USER" -s gitlab-code-graph -w
```

Chạy mỗi giờ bằng cron (`crontab -e`):

```text
0 * * * * cd /đường/dẫn/workspace && GITLAB_API=https://gitlab.company.vn/api/v4 ./scripts/pull-graph.sh >> logs/pull-graph.log 2>&1
```

> **Cron hay Routine của Paperclip?** Dùng cron. Routine của Paperclip tạo một heartbeat run cho agent → tốn lượt LLM
> cho một việc không cần suy luận. Chỉ dùng routine nếu muốn agent *làm gì đó* sau khi graph đổi (vd tóm tắt thay đổi kiến trúc).

---

## 7. Tích hợp Paperclip

### 7.1. Skill `code-graph`

Tạo trong **Skills** của company (UI Paperclip → Skills, hoặc import từ repo skill nội bộ — xem
[Writing a Skill](guides/agent-developer/writing-a-skill.md) và [Skills Store](guides/agent-developer/skills-store.md)).
Gán cho mọi agent có đọc/sửa code. Thay `<REPO_ROOT>` bằng đường dẫn workspace của project.

````markdown
---
name: code-graph
description: >
  Tra cứu kiến trúc, luồng gọi và phạm vi ảnh hưởng của code bằng Graphify trước khi đọc file.
  Dùng khi: bắt đầu một issue, thiết kế/lập kế hoạch, cần biết "X ở đâu / ai gọi X / sửa X ảnh hưởng gì",
  chọn test hồi quy, viết mô tả MR.
  Không dùng khi: tìm chuỗi literal (mã quyền, URL, text UI, env key, cache/queue key) — dùng grep;
  cần nội dung chính xác của một file đã biết — đọc file.
---

# Code graph

Workspace: `<REPO_ROOT>`. Graph nằm ở `<repo>/graphify-out/` (từng repo) và `<REPO_ROOT>/graphify-out/` (gộp).

## Luật cứng
1. KHÔNG mở `graph.json` bằng công cụ đọc file. Chỉ dùng lệnh `graphify ...` hoặc đọc `GRAPH_REPORT.md`, `wiki/`.
2. KHÔNG chạy `graphify hook install`, KHÔNG commit `graphify-out/`.
   `graphify update .` / `save-result` chỉ ghi vào `graphify-out/` và `<REPO_ROOT>/.code-graph/` (không git track) →
   VẪN được chạy kể cả khi task yêu cầu "chỉ đọc".
3. Chuỗi literal → grep. Graph không chứa: đường dẫn route trong decorator, tên env, mã quyền, URL, text UI, key cache/queue.
4. Kết quả graph chỉ là chỉ đường. Trước khi sửa, đọc đúng file:dòng graph trả về.

## Bước 1 — Đầu mỗi lượt (mọi vai)
```bash
cd <REPO_ROOT>/<repo-đang-làm>
graphify update .                 # AST, vài giây, khớp với nhánh hiện tại (được chạy cả khi chỉ đọc)
cat graphify-out/BUILD_INFO.json 2>/dev/null || echo "local@$(git rev-parse --short HEAD)"   # graph ứng với commit nào
```
Đọc `docs/*/<KEY>.md` của ticket (requirement/design/plan/testcases) nếu đã có.
Đọc `<REPO_ROOT>/.code-graph/memory/LESSONS.md` nếu có.

## Bước 2 — Tra cứu
```bash
graphify query "<câu hỏi nghiệp vụ/kiến trúc>" --budget 1500
graphify explain "<Symbol>"
graphify path "<SymbolA>" "<SymbolB>"           # luồng giữa 2 thành phần
graphify affected "<Symbol>" --depth 2          # ai bị ảnh hưởng nếu sửa Symbol
graphify god-nodes --top 10                     # hub kiến trúc
```
Câu hỏi xuyên repo: thêm `--graph <REPO_ROOT>/graphify-out/graph.json`.
Exit code 3 = tên mơ hồ (chọn một ứng viên được liệt kê), 4 = không có node.

## Bước 3 — Theo vai
| Vai | Việc | Ghi vào |
|---|---|---|
| BA / Architect | query + path để khoanh module, luồng liên service | `docs/design/<KEY>.md` |
| Tech Lead | affected cho từng symbol dự kiến sửa | mục **Impact** bắt buộc trong `docs/plan/<KEY>.md` |
| Developer | explain → đọc file:dòng → sửa → `graphify update .` | — |
| QC | file đổi: `git diff --name-only origin/uat...HEAD`; affected cho symbol trong các file đó → chọn test hồi quy | `docs/testcases/<KEY>.md` |
| DevOps | dán bảng Impact vào mô tả MR | MR |

`affected` bỏ sót test gọi method qua mock/biến cục bộ (`svc.method()` trong `*.spec.ts`). Tech Lead và QC LUÔN bổ sung:
```bash
grep -rn "<tênMethod>" <repo>/src <repo>/test <repo>/tests 2>/dev/null | grep -E "\.(spec|test)\.[jt]sx?:|/test_[^/]*\.py:|_test\.py:"
```

## Bước 4 — Ghi bài học (khi kết luận đáng nhớ hoặc khi graph dẫn sai)
```bash
graphify save-result --memory-dir <REPO_ROOT>/.code-graph/memory \
  --question "<câu hỏi>" --answer "<kết luận ngắn>" --type query \
  --nodes <Symbol1> <Symbol2> --outcome useful|dead_end|corrected [--correction "<đúng ra là>"]
```
Không ghi bí mật, token, dữ liệu khách hàng.
````

### 7.2. Gate trong luồng SDLC

| Gate hiện có | Bổ sung |
| :--- | :--- |
| `AI-ARCH-APPROVED` | Design có danh sách module/luồng lấy từ `graphify query`/`path`. |
| `AI-PLAN-APPROVED` | Plan **phải có mục Impact** (output `graphify affected` đã rút gọn). Thiếu → chưa duyệt. |
| `AI-QC-PASSED` | Test hồi quy phủ các node trong Impact và trong `affected` của file thực sự đổi. |
| `merge-request-uat` | Mô tả MR có bảng Impact. Luật "agent không merge" giữ nguyên. |

### 7.3. Định dạng mục Impact (gợi ý)

```markdown
## Impact (graphify affected, depth 2, graph @ <sha 8 ký tự>)
| Symbol sửa | Bị ảnh hưởng | Repo / file:dòng | Hành động |
|---|---|---|---|
| AsrService | asr_stream() | ai-service / app/api/endpoints/asr.py:L35 | Test hồi quy luồng stream |
```

---

## 8. Ghi nhớ quyết định — không dùng AgentMemory

Mô hình này **không dùng AgentMemory**. Mỗi loại thông tin có một nguồn sự thật duy nhất, review được:

| Loại thông tin | Nguồn | Ghi chú |
| :--- | :--- | :--- |
| Cấu trúc code, luồng gọi, ảnh hưởng | Graphify | Luôn khớp commit; không có bản sao bị cũ. |
| Quyết định thiết kế, lý do, ràng buộc | `docs/{requirements,design,plan,testcases}/<KEY>.md` | Đi qua MR như code. Tra lại bằng grep theo KEY/từ khoá. |
| Trạng thái ticket | Jira | Skill chuyển trạng thái Jira đang có. |
| Bài học, kết luận sai từng gặp | `graphify save-result` → `graphify reflect` → `LESSONS.md` | `<REPO_ROOT>/.code-graph/memory/` — trong workspace nhưng chặn git bằng `.git/info/exclude`. |

Gom bài học định kỳ (có thể đặt chung cron, ví dụ mỗi ngày):

```bash
graphify reflect --memory-dir <REPO_ROOT>/.code-graph/memory \
  --out <REPO_ROOT>/.code-graph/memory/LESSONS.md \
  --graph <REPO_ROOT>/graphify-out/graph.json
```

> Không để `--memory-dir` trong `graphify-out/` — thư mục đó bị `pull-graph.sh` ghi đè.
>
> **Không dùng `~`** cho `--memory-dir`: agent Paperclip (adapter `paperclip_runner`/acpx) chạy với HOME tạm riêng
> từng run (`~/.paperclip/.../acpx/<id>/home`) và sandbox chỉ cho ghi trong workspace. Ghi vào `~` sẽ mất và agent
> khác không đọc được (phát hiện ở smoke test FINAA-17). Luôn dùng đường dẫn tuyệt đối trong workspace.

Đổi lại: mất tìm kiếm ngữ nghĩa xuyên ticket cũ. Với khối lượng ticket thông thường, grep trong `docs/` là đủ.

---

## 9. Checklist áp dụng cho project mới

**GitLab (mỗi repo)**
- [ ] `graphify-out/` có trong `.gitignore`.
- [ ] Thêm `.gitlab-ci/code-graph.yml` + dòng `include`. Bật `tags` nếu runner yêu cầu.
- [ ] Bật Package Registry, đặt cleanup policy.
- [ ] Merge một thay đổi nhỏ vào `uat` → job `code-graph` xanh → thấy package `code-graph/uat-latest`.

**Máy chạy Paperclip**
- [ ] `graphify` cài đúng phiên bản ghim (`graphify --version`).
- [ ] Token `read_api` lưu trong Keychain (`gitlab-code-graph`).
- [ ] `code-graph.repos` + `scripts/pull-graph.sh`; chạy tay một lần thành công.
- [ ] Cron mỗi giờ; log ở `logs/pull-graph.log`.

**Paperclip**
- [ ] Skill `code-graph` (đã thay `<REPO_ROOT>`, `<project>`) gán cho các agent code.
- [ ] Bỏ skill `agentmemory` khỏi agent (nếu đang gán).
- [ ] Cập nhật tiêu chí gate: mục Impact trong plan, test hồi quy theo affected, Impact trong MR.
- [ ] Chạy một issue smoke test (như `FINAA-1`) và kiểm tra plan có Impact đúng.

---

## 10. Bảo mật

- CI chỉ dùng `CI_JOB_TOKEN`; máy local dùng token `read_api` trong Keychain — **không** ghi token vào skill, script, `.repos`.
- `--code-only` → không gọi LLM, không gửi source ra ngoài. Nếu sau này bật trích xuất docs (cần LLM), dùng backend
  nội bộ (`OPENAI_BASE_URL` trỏ về server self-host) thay vì API công cộng.
- Graph lộ toàn bộ cấu trúc code: Package Registry để private theo project; không publish `graph.html` công khai
  (nếu dùng GitLab Pages thì bật Access control).
- Paperclip giữ `local_trusted` + `127.0.0.1`. Không mở cổng chỉ để nhận webhook.

---

## 11. Hạn chế và các điểm chưa kiểm chứng

| Điểm | Trạng thái |
| :--- | :--- |
| Lệnh graphify (`extract --code-only`, `cluster-only`, `export wiki`, `merge-graphs`, `query`, `explain`, `affected`, `save-result`, `reflect`) | Đã chạy thử local với 0.9.111. |
| Job `code-graph` trên GitLab runner thật (image `python:3.12-slim`, upload Package Registry) | **Chưa chạy** — kiểm tra ở lần merge đầu. |
| `pull-graph.sh` gọi API Package Registry thật | **Chưa chạy** với GitLab thật. |
| Repomix (mục 5.4) | **Chưa chạy thử**, chưa ghim version. |
| `--code-only` không index Markdown trong `docs/` | Graph không nối ticket ↔ code. Tra quyết định bằng grep. |
| `--no-label` | Cộng đồng tên `Community N` thay vì tên có nghĩa. |
| Mức tiết kiệm token | Chưa đo. Đo bằng `graphify benchmark <graph.json>` trước khi báo cáo số liệu. |
| `affected` không thấy test gọi qua mock/biến cục bộ | Đã xác nhận ở smoke test FINAA-16 (`push.service.spec.ts`). Skill bắt buộc grep bổ sung. |
| Smoke test agent Paperclip (FINAA-16, Architect, chỉ đọc, xuyên service) | Đạt: dùng query/path/explain/affected, không gọi AgentMemory, ~100s. |

---

## 12. Xử lý sự cố

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
| :--- | :--- | :--- |
| Job `code-graph` không xuất hiện | Push vào nhánh khác `uat`/`main`, hoặc pipeline MR | Đúng thiết kế. Kiểm tra `rules`. |
| Job đỏ ở bước upload (401/403) | Package Registry tắt hoặc quyền job token | Bật Packages; kiểm tra quyền project. |
| Job đỏ trước cả khi chạy script: `Authentication by CI/CD job token not allowed from <repo> to project #N` (403) khi clone submodule | Đã bật `GIT_SUBMODULE_STRATEGY` nhưng repo submodule chưa cho phép job token của repo này | Giữ `GIT_SUBMODULE_STRATEGY: none` (mặc định của chuẩn) và cho từng repo submodule có job `code-graph` riêng; hoặc thêm repo này vào *Settings → CI/CD → Job token permissions* của từng repo submodule. (Gặp thật ở backend-core với 7 submodule `mcp-plugins/*`: xử lý bằng allowlist — thêm `fv-ai/ai-backend-core` vào **trang của từng repo submodule**, không phải trang của repo cha; quyền "User membership and role"; rồi Retry job.) |
| `pull-graph.sh` báo "chưa có graph" | Chưa có lần merge nào sau khi thêm job, hoặc token thiếu `read_api` | Merge một thay đổi nhỏ; kiểm tra token. |
| `graphify query` exit 3 | Tên mơ hồ | Chọn một ứng viên được liệt kê, hoặc dùng `--seed <id>`. |
| `graphify query` exit 4 | Không có node khớp (thường là chuỗi literal) | Dùng grep. |
| `graphify update .` từ chối vì graph nhỏ đi | Vừa xoá/đổi tên nhiều code | `graphify update . --force`. |
| Graph gộp thiếu repo | Repo đó chưa có `graphify-out/graph.json` | Kiểm tra log `[repo] bỏ qua`. |
