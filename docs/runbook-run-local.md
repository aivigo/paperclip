---
title: Runbook - Hướng dẫn chạy Paperclip Local
summary: Hướng dẫn chi tiết từng bước cài đặt, cấu hình, khởi chạy và xử lý sự cố khi chạy Paperclip trên môi trường máy cục bộ (Local).
---

# Runbook: Hướng dẫn chạy Paperclip Local

Tài liệu này cung cấp quy trình chuẩn để cài đặt, cấu hình và vận hành **Paperclip** trên môi trường cục bộ (local machine) phục vụ mục đích phát triển (development), thử nghiệm (testing) hoặc tự lưu trữ (self-hosting).

---

## 1. Tổng quan & Kiến trúc Local

Paperclip là nền tảng quản trị (control plane) dành cho các công ty AI Agent tự hành. Khi chạy trên môi trường cục bộ:

- **Zero-Dependency Database**: Paperclip tích hợp sẵn **Embedded PostgreSQL**. Bạn **không** cần cài đặt PostgreSQL riêng hay cấu hình container Docker cho database. Dữ liệu sẽ tự động được lưu trữ tại `~/.paperclip/instances/default/db`.
- **API Server & Web UI**: Cả backend (Express REST API) và frontend (React + Vite) đều được phục vụ đồng nhất tại:
  - **URL mặc định**: `http://localhost:3100`
- **Lưu trữ tệp (Storage)**: Sử dụng nhà cung cấp lưu trữ cục bộ (`local_disk`) tại `~/.paperclip/instances/default/data/storage`.
- **Bảo mật bí mật (Secrets)**: Khóa chính (master key) được tạo tự động tại `~/.paperclip/instances/default/secrets/master.key`.

---

## 2. Yêu cầu hệ thống (Prerequisites)

Trước khi bắt đầu, đảm bảo máy tính của bạn đáp ứng các yêu cầu sau:

| Công cụ | Phiên bản yêu cầu | Cách kiểm tra |
| :--- | :--- | :--- |
| **Node.js** | `>= 24.11` | `node -v` |
| **pnpm** | `>= 9.x` | `pnpm -v` |
| **Git** | Bất kỳ bản ổn định nào | `git --version` |
| **Hệ điều hành** | macOS, Linux, hoặc Windows (thông qua WSL2) | `uname -s` |

> [!IMPORTANT]
> Paperclip yêu cầu **Node.js 24.11+**. Nếu bạn đang dùng `nvm`, hãy chuyển phiên bản bằng lệnh:
> ```sh
> nvm install 24.11
> nvm use 24.11
> ```

---

## 3. Các phương thức khởi chạy

Tùy vào mục đích sử dụng, bạn có thể lựa chọn 1 trong 3 phương thức sau:

```mermaid
flowchart TD
    A["Mục đích sử dụng Paperclip"] --> B{"Bạn là ai / Mục tiêu?"}
    B -->|"Lập trình viên / Sửa mã nguồn"| C["Cách 1: Từ Source Code (Clone Repo)"]
    B -->|"Chỉ muốn dùng thử / Dùng ngay"| D["Cách 2: Chạy nhanh qua NPX"]
    B -->|"Không muốn cài Node.js local"| E["Cách 3: Chạy qua Docker"]
```

---

### Cách 1: Khởi chạy từ Source Code (Dành cho Developer / Contributor)

Đây là cách tiêu chuẩn khi bạn làm việc trực tiếp trong repository Paperclip.

#### Bước 1: Clone mã nguồn và cài đặt dependencies

```sh
# Clone repository
git clone https://github.com/paperclip-ai/paperclip.git
cd paperclip

# Cài đặt toàn bộ thư viện trong monorepo
pnpm install
```

*(Tùy chọn dành cho agent / sub-worktree)*: Bạn có thể chạy script preflight tối ưu hóa bộ nhớ đệm:
```sh
node scripts/agent-preflight.mjs
```

#### Bước 2: Khởi chạy Development Server

Bạn có các lựa chọn lệnh chạy:

1. **Chế độ Watch Mode (Khuyên dùng khi code):**
   ```sh
   pnpm dev
   ```
   - Chạy server và UI với cơ chế hot-reload / watch file.
   - Tự động phát hiện thay đổi trong các gói workspace (bao gồm adapters).
   - Truy cập ngay tại: [http://localhost:3100](http://localhost:3100).

2. **Chế độ Chạy một lần (Không watch, tự động apply database migrations):**
   ```sh
   pnpm dev:once
   ```

3. **Chế độ One-Command Run (Tự động Onboarding + Doctor):**
   ```sh
   pnpm paperclipai run
   ```
   - Tự động chạy quy trình onboarding nếu chưa có file cấu hình.
   - Tự động chạy kiểm tra chẩn đoán `doctor` và tự sửa lỗi nếu cần.
   - Khởi động server khi mọi kiểm tra đều đạt.

#### Thử nghiệm nhanh: One-Command Test-Drive
Nếu bạn muốn tạo ngay một môi trường cô lập trong thư mục tạm, có sẵn **Test Company** và **CEO Agent**, hãy chạy:

- Với **Anthropic (Claude)**:
  ```sh
  ANTHROPIC_API_KEY=your_anthropic_api_key pnpm paperclipai test-drive
  ```
- Với **OpenAI (Codex / GPT)**:
  ```sh
  OPENAI_API_KEY=your_openai_api_key pnpm paperclipai test-drive --harness codex --model gpt-5.4
  ```
- Với **OpenRouter (OpenCode)**:
  ```sh
  OPENROUTER_API_KEY=your_openrouter_api_key pnpm paperclipai test-drive --harness opencode --model openrouter/anthropic/claude-sonnet-4.5
  ```

---

### Cách 2: Chạy nhanh qua NPX (Không cần clone repo)

Dành cho người dùng muốn trải nghiệm Paperclip mà không cần clone mã nguồn:

```sh
# Khởi tạo và thiết lập lần đầu (tự động cấu hình môi trường)
npx paperclipai onboard --yes

# Khởi chạy server Paperclip
npx paperclipai run
```

Sau khi chạy, mở trình duyệt tại: [http://localhost:3100](http://localhost:3100).

> [!TIP]
> Nếu bạn dùng private npm registry trong `~/.npmrc` và gặp lỗi `E404`, hãy chỉ định registry công khai:
> ```sh
> npx --registry https://registry.npmjs.org paperclipai onboard --yes
> ```

---

### Cách 3: Chạy qua Docker

Nếu bạn muốn chạy Paperclip đóng gói hoàn toàn trong container mà không cần cài đặt Node.js hay pnpm trên máy:

#### Bước 1: Tạo các secret bắt buộc
Docker Compose yêu cầu `BETTER_AUTH_SECRET` để ký session xác thực và `PAPERCLIP_TOOL_ACTION_SIGNING_SECRET` để ký các hành động phê duyệt công cụ. Tạo nhanh file `.env` tại thư mục gốc:

```sh
cat << 'EOF' > .env
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
PAPERCLIP_TOOL_ACTION_SIGNING_SECRET=$(openssl rand -hex 32)
EOF
```

> [!TIP]
> Việc lưu 2 giá trị này vào file `.env` giúp phiên đăng nhập và các phê duyệt của bạn không bị mất sau mỗi lần khởi động lại container.

#### Bước 2: Khởi chạy với Docker Compose
```sh
# Chạy Compose từ thư mục gốc của project
docker compose -f docker/docker-compose.quickstart.yml up --build
```

*(Hoặc truyền trực tiếp biến môi trường không cần tạo file `.env`)*:
```sh
BETTER_AUTH_SECRET=$(openssl rand -hex 32) \
PAPERCLIP_TOOL_ACTION_SIGNING_SECRET=$(openssl rand -hex 32) \
docker compose -f docker/docker-compose.quickstart.yml up --build
```

#### Cách chạy thủ công qua lệnh `docker run`:
```sh
docker build -t paperclip-local .
docker run --name paperclip \
  -p 3100:3100 \
  -e HOST=0.0.0.0 \
  -e PAPERCLIP_HOME=/paperclip \
  -e BETTER_AUTH_SECRET=$(openssl rand -hex 32) \
  -e PAPERCLIP_TOOL_ACTION_SIGNING_SECRET=$(openssl rand -hex 32) \
  -v "$(pwd)/data/docker-paperclip:/paperclip" \
  paperclip-local
```

---

## 4. Kiểm tra trạng thái hệ thống (Health Checks & Verification)

Sau khi server khởi động, mở một terminal mới để kiểm tra:

### 1. Kiểm tra API Health
```sh
curl http://localhost:3100/api/health
```
**Kết quả mong đợi:**
```json
{"status":"ok"}
```

### 2. Kiểm tra danh sách Company
```sh
curl http://localhost:3100/api/companies
```
**Kết quả mong đợi:** Trả về một mảng JSON (ví dụ: `[]` nếu là cài đặt mới).

### 3. Kiểm tra chẩn đoán hệ thống (Doctor)
```sh
pnpm paperclipai doctor
```
Lệnh này sẽ kiểm tra tính toàn vẹn của database, các thư mục quyền hạn, tệp cấu hình và tính sẵn sàng của hệ thống.

### 4. Mở giao diện Board UI
Mở trình duyệt và truy cập:
👉 [http://localhost:3100](http://localhost:3100)

---

## 5. Quản lý trạng thái và Dữ liệu Cục bộ

### Cấu trúc thư mục dữ liệu (`~/.paperclip/instances/default/`)

Mọi trạng thái runtime được quản lý trong thư mục instance:

```text
~/.paperclip/instances/default/
├── config.json               # Tệp cấu hình runtime
├── .env                      # Biến môi trường riêng của instance
├── db/                       # Cơ sở dữ liệu Embedded PostgreSQL
├── data/
│   ├── storage/              # File upload / attachments
│   └── backups/              # Các bản backup tự động
├── logs/                     # File log của server
├── secrets/master.key        # Master key mã hóa dữ liệu nhạy cảm
└── workspaces/<agent-id>/    # Thư mục làm việc mặc định của từng Agent
```

### Quản lý tiến trình Dev (Process Management)

Paperclip cung cấp các lệnh quản lý tiến trình tích hợp sẵn:

```sh
# Xem danh sách các tiến trình Paperclip đang chạy
pnpm dev:list

# Dừng tiến trình dev đang chạy
pnpm dev:stop
```

### Tách biệt dữ liệu với `--data-dir`

Nếu muốn chạy trên một thư mục dữ liệu riêng biệt (không ảnh hưởng đến `~/.paperclip/` mặc định):

```sh
pnpm dev --data-dir ./tmp/paperclip-dev
```
Khi muốn kiểm tra danh sách hoặc dừng instance này:
```sh
pnpm dev:list --data-dir ./tmp/paperclip-dev
pnpm dev:stop --data-dir ./tmp/paperclip-dev
```

### Reset cơ sở dữ liệu về ban đầu (Wipe & Clean Start)

Khi muốn xóa trắng toàn bộ dữ liệu dev để bắt đầu lại:

```sh
# 1. Dừng server nếu đang chạy
pnpm dev:stop

# 2. Xóa thư mục database cục bộ
rm -rf ~/.paperclip/instances/default/db

# 3. Khởi động lại (hệ thống sẽ tự động tạo mới database và apply migrations)
pnpm dev
```

### Sao lưu cơ sở dữ liệu (Manual Database Backup)

Mặc định hệ thống tự động backup mỗi 60 phút và lưu tại `~/.paperclip/instances/default/data/backups`. Bạn cũng có thể kích hoạt backup thủ công bất kỳ lúc nào:

```sh
pnpm db:backup
# hoặc
pnpm paperclipai db:backup
```

---

## 6. Cấu hình mở rộng & Tùy chọn nâng cao

### Mở quyền truy cập qua Mạng nội bộ (LAN) hoặc Tailscale

Mặc định `pnpm dev` chỉ bind vào loopback (`127.0.0.1`). Bạn có thể mở rộng:

```sh
# Cho phép truy cập trong mạng LAN (kèm cơ chế xác thực)
pnpm dev --bind lan

# Cho phép truy cập thông qua Tailnet (Tailscale)
pnpm dev --bind tailnet
```

### Chế độ Mobile-friendly Preview (`pnpm dev:mobile`)

Vite dev server mặc định phục vụ module graph chưa bundle, có thể chậm khi truy cập từ điện thoại hoặc qua kết nối yếu. Chế độ mobile build bundle tối ưu và chạy preview server trên cổng `3101`:

```sh
# Build UI và mở preview server tại port 3101 (proxy API về port 3100)
pnpm dev:mobile

# Hoặc chạy song song cả Dev server (:3100) lẫn Mobile Preview (:3101)
pnpm dev:both
```

### Sử dụng PostgreSQL bên ngoài (Optional External Database)

Nếu bạn muốn kết nối đến một PostgreSQL server có sẵn thay vì embedded PostgreSQL:

```sh
export DATABASE_URL="postgres://username:password@localhost:5432/paperclip_dev"
pnpm dev
```

---

## 7. Các bước thao tác tiếp theo trên Web UI

Sau khi server đã chạy tại `http://localhost:3100`:

1. **Tạo Company đầu tiên**: Nhập tên công ty và thông tin mô tả cơ bản.
2. **Thiết lập Goal (Mục tiêu)**: Định nghĩa mục tiêu kinh doanh/kỹ thuật mà đội ngũ agent cần đạt được.
3. **Thêm Agent**:
   - Tạo nhân sự agent đầu tiên (ví dụ: `CEO Agent`).
   - Chọn **Adapter** phù hợp (`claude_local`, `codex_local`, `gemini_local`, v.v.).
   - Cấu hình thư mục làm việc (`cwd`), API Key hoặc biến môi trường cho model.
4. **Xây dựng cơ cấu tổ chức (Org Structure)**: Thêm các agent cấp dưới và thiết lập quan hệ báo cáo.
5. **Cấp ngân sách (Budget) & Gán việc (Tasks)**: Phân bổ hạn mức chi phí (token/USD) và giao task.
6. **Kích hoạt Heartbeat**: Nhấn **Start** để các agent bắt đầu chu kỳ thực thi tự hành.

---

## 8. Bảng tổng hợp các lệnh thường dùng (Cheatsheet)

| Tác vụ | Lệnh |
| :--- | :--- |
| **Cài đặt thư viện** | `pnpm install` |
| **Chạy dev (Watch mode)** | `pnpm dev` |
| **Chạy dev 1 lần (No watch)** | `pnpm dev:once` |
| **One-command Onboard & Run** | `pnpm paperclipai run` |
| **Kiểm tra tiến trình đang chạy** | `pnpm dev:list` |
| **Dừng tiến trình dev** | `pnpm dev:stop` |
| **Kiểm tra chẩn đoán hệ thống** | `pnpm paperclipai doctor` |
| **Cấu hình instance** | `pnpm paperclipai configure` |
| **Chạy Storybook UI** | `pnpm storybook` (port 6006) |
| **Kiểm tra Healthcheck API** | `curl http://localhost:3100/api/health` |
| **Backup database thủ công** | `pnpm db:backup` |
| **Xóa sạch database dev** | `rm -rf ~/.paperclip/instances/default/db` |

---

## 9. Xử lý sự cố thường gặp (Troubleshooting)

### Sự cố 1: Lỗi phiên bản Node.js không tương thích
- **Triệu chứng**: Thông báo lỗi yêu cầu phiên bản Node.js cao hơn hoặc cú pháp không hỗ trợ.
- **Giải pháp**: Kiểm tra `node -v`. Cần đảm bảo Node.js từ `24.11` trở lên. Sử dụng `nvm` hoặc `fnm` để nâng cấp:
  ```sh
  nvm install 24.11 && nvm use 24.11
  ```

### Sự cố 2: Cổng 3100 đã bị chiếm dụng (Port 3100 in use)
- **Triệu chứng**: `Error: listen EADDRINUSE: address already in use :::3100`.
- **Giải pháp**:
  ```sh
  # Dừng tiến trình Paperclip trước đó
  pnpm dev:stop

  # Hoặc tìm PID đang giữ port 3100 và tắt:
  lsof -ti :3100 | xargs kill -9
  ```

### Sự cố 3: Lỗi khi khởi tạo Embedded PostgreSQL
- **Triệu chứng**: Database bị lock hoặc không thể khởi động tiến trình postgres nhúng.
- **Giải pháp**:
  1. Kiểm tra xem có tiến trình postgres nhúng nào bị treo không:
     ```sh
     pkill -f "postgres.*paperclip"
     ```
  2. Nếu dữ liệu bị hỏng, xóa thư mục db để hệ thống tái tạo mới:
     ```sh
     rm -rf ~/.paperclip/instances/default/db
     pnpm dev
     ```

### Sự cố 4: `npx paperclipai` gặp lỗi `E404 Not Found`
- **Triệu chứng**: Khi chạy `npx paperclipai onboard`, npm báo lỗi 404 không tìm thấy package.
- **Nguyên nhân**: File `~/.npmrc` trỏ tới private registry (như GitHub Packages, Verdaccio, Nexus).
- **Giải pháp**: Ép npm dùng registry công khai:
  ```sh
  npx --registry https://registry.npmjs.org paperclipai onboard --yes
  ```

### Sự cố 5: Lỗi thiếu quyền ghi thư mục
- **Triệu chứng**: Lỗi `EACCES: permission denied` khi ghi vào `~/.paperclip/`.
- **Giải pháp**: Đảm bảo user hiện tại sở hữu thư mục cấu hình:
  ```sh
  sudo chown -R $(whoami) ~/.paperclip
  ```

### Sự cố 6: Lỗi `BETTER_AUTH_SECRET is missing a value` khi chạy Docker Compose
- **Triệu chứng**:
  ```text
  error while interpolating services.paperclip.environment.BETTER_AUTH_SECRET: required variable BETTER_AUTH_SECRET is missing a value: BETTER_AUTH_SECRET must be set
  ```
- **Nguyên nhân**: File `docker/docker-compose.quickstart.yml` yêu cầu biến môi trường `BETTER_AUTH_SECRET` để ký session xác thực nhưng biến này chưa được khai báo.
- **Giải pháp**:
  - **Cách 1 (Khuyên dùng)**: Tạo file `.env` tại thư mục gốc:
    ```sh
    echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)" >> .env
    echo "PAPERCLIP_TOOL_ACTION_SIGNING_SECRET=$(openssl rand -hex 32)" >> .env
    ```
    Sau đó chạy lại lệnh `docker compose -f docker/docker-compose.quickstart.yml up --build`.
  - **Cách 2**: Chạy kèm biến môi trường trực tiếp trên dòng lệnh:
    ```sh
    BETTER_AUTH_SECRET=$(openssl rand -hex 32) docker compose -f docker/docker-compose.quickstart.yml up --build
    ```

---

## 10. Hướng dẫn chạy File và Tích hợp MCP (Model Context Protocol)

**MCP (Model Context Protocol)** là giao thức mở cho phép các AI Agent kết nối với các công cụ (tools), tài nguyên file (resources) và ứng dụng bên ngoài. Trong Paperclip, có 3 kịch bản chính liên quan đến việc chạy file qua MCP:

```mermaid
flowchart LR
    subgraph KichBanA["Kịch bản A: Agent gọi File MCP Server"]
        AgentA["Paperclip Agent"] -->|"stdio / json-rpc"| FileServer["File MCP Server (Node/Python)"]
    end
    subgraph KichBanB["Kịch bản B: Chạy File Fixture Test"]
        Dev["Developer"] -->|"pnpm smoke:mcp-fixtures"| SmokeHarness["MCP Harness & Fixture Files"]
    end
    subgraph KichBanC["Kịch bản C: Client ngoài gọi Paperclip"]
        Client["Claude / Cursor / OpenCode"] -->|"HTTP POST /mcp/paperclip"| PaperclipMCP["Paperclip Public MCP"]
    end
```

---

### Kịch bản 1: Tạo và chạy một File MCP Server tùy biến (Custom MCP Server)

Khi bạn viết một file script (Node.js hoặc Python) chứa các công cụ xử lý file hoặc nghiệp vụ riêng và muốn Agent trong Paperclip gọi nó qua giao thức `stdio`.

#### Bước 1: Viết file MCP Server (Ví dụ bằng Node.js)

Tạo file `my-file-tools.mjs`:

```javascript
#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "node:fs/promises";
import path from "node:path";

const server = new Server(
  { name: "my-file-tools", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

// 1. Khai báo danh sách tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "read_custom_file",
        description: "Đọc nội dung một file văn bản",
        inputSchema: {
          type: "object",
          properties: {
            filePath: { type: "string", description: "Đường dẫn file cần đọc" },
          },
          required: ["filePath"],
        },
      },
    ],
  };
});

// 2. Xử lý khi Agent gọi tool
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === "read_custom_file") {
    const targetPath = path.resolve(request.params.arguments.filePath);
    try {
      const content = await fs.readFile(targetPath, "utf-8");
      return {
        content: [{ type: "text", text: content }],
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: `Lỗi đọc file: ${err.message}` }],
      };
    }
  }
  throw new Error(`Tool không tồn tại: ${request.params.name}`);
});

// 3. Khởi chạy transport stdio
const transport = new StdioServerTransport();
await server.connect(transport);
```

#### Bước 2: Kiểm tra chạy thử file MCP Server trước khi tích hợp

Trước khi cấu hình vào Agent, hãy chạy kiểm thử file bằng công cụ **MCP Inspector**:

```sh
# Chạy MCP Inspector kiểm tra giao tiếp JSON-RPC với file script
npx @modelcontextprotocol/inspector node /duong-dan-tuyet-doi/my-file-tools.mjs
```
Trình duyệt sẽ mở giao diện web trực quan để bạn kiểm tra danh sách tools và chạy thử nghiệm lệnh `Call Tool`.

#### Bước 3: Cấu hình file MCP vào Agent trong Paperclip

1. Truy cập giao diện Paperclip tại `http://localhost:3100`.
2. Mở Agent cần gán tool (hoặc vào cấu hình Adapter của Agent).
3. Trong phần cấu hình MCP Server của Agent, khai báo dạng JSON (stdio transport):

```json
{
  "mcpServers": {
    "my-file-tools": {
      "command": "node",
      "args": ["/duong-dan-tuyet-doi/my-file-tools.mjs"],
      "env": {
        "NODE_ENV": "development"
      }
    }
  }
}
```

> [!TIP]
> Luôn sử dụng **đường dẫn tuyệt đối** cho `args` để đảm bảo Agent dù đứng ở bất kỳ thư mục làm việc (`cwd`) nào cũng thực thi được file server.

---

### Kịch bản 2: Chạy các File MCP Fixture có sẵn trong mã nguồn Paperclip

Paperclip có sẵn bộ file MCP Server fixture để kiểm tra giao thức và quyền hạn tại:
- `scripts/mcp-fixtures/servers/stdio-fixture.mjs` (chạy qua stdio)
- `scripts/mcp-fixtures/servers/http-fixture.mjs` (chạy qua HTTP)

#### 1. Chạy bộ Harness kiểm thử tự động toàn diện:
```sh
pnpm smoke:mcp-fixtures
```
Lệnh này sẽ tự động:
- Khởi động tiến trình chạy file `stdio-fixture.mjs`.
- Khởi động file `http-fixture.mjs`.
- Thực hiện kiểm tra các lệnh: allow/deny, phê duyệt quyền ghi, xử lý lỗi crash, và xác thực idempotency.

#### 2. Chạy trỏ vào Paperclip dev instance đang bật:
```sh
pnpm smoke:mcp-fixtures -- --paperclip-url http://127.0.0.1:3100 --require-paperclip
```

#### 3. Chạy kiểm thử End-to-End User Stories của MCP:
```sh
pnpm test:e2e:mcp-user-stories
```

#### 4. Chạy trực tiếp một file stdio fixture từ dòng lệnh:
Bạn có thể tự chạy file stdio server bằng Node.js và gửi message JSON-RPC qua stdin:
```sh
node scripts/mcp-fixtures/servers/stdio-fixture.mjs
```
Nhập request khởi tạo:
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test-client","version":"1.0"}}}
```
Server sẽ trả về JSON danh sách capability và sẵn sàng cho lệnh `tools/list` hay `tools/call`.

---

### Kịch bản 3: Kết nối Trợ lý bên ngoài (Claude Desktop, Cursor, OpenCode) vào Paperclip qua MCP

Paperclip có thể đóng vai trò là một MCP Server (`Public MCP Server`), cho phép các công cụ lập trình bên ngoài truy cập và thực thi các tác vụ / file trong Paperclip.

#### Bước 1: Kích hoạt MCP Server trên Paperclip
1. Mở giao diện Paperclip tại `http://localhost:3100`.
2. Vào **Settings → Experimental → Assistant connections (MCP)** và bật `ON`.
3. Endpoint phục vụ MCP là: `http://localhost:3100/mcp/paperclip`.

#### Bước 2: Cấu hình Client bên ngoài

##### A. Đối với Claude Desktop
Mở file cấu hình Claude Desktop:
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

Thêm cấu hình:
```json
{
  "mcpServers": {
    "paperclip": {
      "command": "npx",
      "args": ["-y", "@paperclipai/mcp-connector", "http://localhost:3100"]
    }
  }
}
```

##### B. Đối với OpenCode
Thêm vào file cấu hình `opencode.json` của dự án:
```json
{
  "mcp": {
    "paperclip": {
      "type": "remote",
      "url": "http://localhost:3100/mcp/paperclip"
    }
  }
}
```
Sau đó chạy lệnh ủy quyền:
```sh
opencode mcp auth paperclip
```
Phê duyệt quyền truy cập công ty trên trình duyệt, sau đó khởi động lại OpenCode (`opencode web`).

##### C. Đối với Cursor / Claude Code CLI
Vào phần Settings > Features > MCP Servers trong Cursor, thêm một MCP Server loại `command` hoặc `sse`/`http` trỏ tới URL Paperclip cục bộ của bạn.

---

### Tóm tắt các lệnh MCP trong Paperclip

| Lệnh | Mục đích |
| :--- | :--- |
| `pnpm smoke:mcp-fixtures` | Chạy bộ test harness kiểm thử các file MCP fixture (stdio & HTTP) |
| `pnpm test:e2e:mcp-user-stories` | Chạy kiểm thử tương tác MCP end-to-end với giao diện và database |
| `npx @modelcontextprotocol/inspector <cmd>` | Giao diện đồ họa để debug/chạy thử bất kỳ file MCP server nào |
| `POST /mcp/paperclip` | Endpoint HTTP Streamable MCP của Paperclip phục vụ client bên ngoài |


