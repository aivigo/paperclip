# Cài đặt plugin Telegram cho Paperclip (local)

Plugin: `paperclip-plugin-telegram` v0.8.1 (plugin cộng đồng)
Plugin ID trong instance: `f307c0c1-f7c4-4d12-902a-2a079f9d7b17` (trạng thái `ready`)

## 0. Sự cố đã gặp khi cài và cách xử lý

Lệnh `POST /api/plugins/install {"packageName":"paperclip-plugin-telegram"}` lỗi `EALLOWSCRIPTS`.

Nguyên nhân:

- `~/.npmrc` có dòng `allow-scripts=@github/keytar,node-pty`.
- Khi Paperclip chạy bằng `pnpm dev`, pnpm chuyển dòng này thành biến môi trường `npm_config_allow_scripts`, và lệnh `npm install --prefix …` mà server gọi sẽ kế thừa biến đó.
- npm 11.19 không chấp nhận `allow-scripts` truyền qua CLI hoặc biến môi trường khi cài vào một thư mục project, nên báo lỗi.
- Có thể tái hiện bằng `npm_config_allow_scripts=x npm install … --prefix ~/.paperclip/plugins`.

Cách đã dùng (không cần sửa `~/.npmrc`, không cần khởi động lại server):

```bash
cd ~/.paperclip/plugins
env -u npm_config_allow_scripts npm install paperclip-plugin-telegram --save --ignore-scripts
```

```bash
curl -X POST http://127.0.0.1:3100/api/plugins/install \
  -H "Content-Type: application/json" \
  -d "{\"packageName\":\"$HOME/.paperclip/plugins/node_modules/paperclip-plugin-telegram\",\"isLocalPath\":true}"
```

Khi cần nâng cấp plugin, chạy lại hai lệnh trên với version mới.

## 0b. Bot im lặng dù plugin vẫn "ready": bản vá cục bộ cho vòng polling

Triệu chứng: plugin hiện `ready`, các lệnh trong group không được trả lời, và log server có hai dòng:

```
ERROR: host handler error {"method":"state.get"}  err: "Missing or unknown invocation scope"
ERROR: [plugin] Polling loop crashed  error: "JsonRpcCallError: Missing or unknown invocation scope"
```

Nguyên nhân: plugin khởi động vòng long-polling **bên trong** lần host gửi cấu hình cho nó. Lệnh `state.get` đầu tiên của vòng đó (đọc offset ở phạm vi instance) được gửi khi lần gửi cấu hình vẫn chưa xong. Host từ chối mọi lệnh gọi không gắn company trong lúc còn một invocation khác đang chạy. Plugin không bắt lỗi này, nên vòng polling chết luôn và không tự khởi động lại.

Bản vá cục bộ trong `~/.paperclip/plugins/node_modules/paperclip-plugin-telegram/dist/worker.js` (hàm `pollUpdates`) cho phép đọc offset ban đầu thử lại mỗi giây, tối đa 60 lần. File gốc được lưu ở `worker.js.orig`. **Mỗi lần cài lại hoặc nâng cấp plugin, bản vá sẽ mất.** Khi đó cần vá lại, hoặc báo lỗi để tác giả sửa ở repo `mvanhorn/paperclip-plugin-telegram`.

Sau khi vá: tắt rồi bật lại plugin trong Plugin Manager. Log đúng sẽ có dòng `Telegram poll tick` và không còn `Polling loop crashed`.

### Sửa ở host (repo Paperclip)

Bản vá trên chỉ xử lý lần đọc đầu tiên. Gốc lỗi nằm ở host: mỗi sự kiện gửi tới plugin qua `notify("onEvent")` đăng ký một invocation sống tới 15 phút (`MAX_RPC_TIMEOUT_MS`). Trong suốt thời gian đó, `contextForWorkerMessage` đánh dấu mọi lệnh gọi chủ động không gắn company là `invalid`, nên vòng polling gần như luôn bị chặn.

Đã sửa trong `server/src/services/plugin-worker-manager.ts`:

- Invocation tạo từ thông báo được gắn cờ `notification`.
- Cờ này không còn làm các lệnh gọi chủ động bị đánh dấu `invalid`.
- Lệnh gọi cần company vẫn bị từ chối như cũ. Trường hợp agent-origin giữ nguyên.

Test kèm theo: `admits an unscoped proactive call while an event notification's scope is still registered` trong `server/src/__tests__/plugin-worker-manager.test.ts`.

Ngoài ra, plugin còn được vá thêm để tự thử lại khi gặp lỗi `Missing or unknown invocation scope`, phòng trường hợp lỗi này vẫn xảy ra thoáng qua.

## 0c. Topic theo vai trò agent (bản vá cục bộ)

Các file đã vá:

- `dist/worker.js`
- `dist/acp-bridge.js`
- `dist/local-topic-agents.js` (file mới)

File gốc được lưu ở `*.orig`. Cài lại hoặc nâng cấp plugin sẽ làm mất bản vá.

Cách hoạt động:

- **Gán topic cho agent:** topic có tên trùng tên agent (ví dụ "Tech Lead", "Developer") tự được gán cho agent đó. Plugin nhận tên topic khi topic được tạo hoặc đổi tên, hoặc khi có tin nhắn đầu tiên trong topic. Có thể gán thủ công bằng cách gõ trong topic `/agent_topic <tên agent>`. Gõ `/agent_topic` không kèm tên để xem topic đang gán với agent nào.
- **Telegram → Paperclip:** tin gõ trong topic của agent sẽ thành task `[Telegram] …` giao cho agent đó. Bot xác nhận bằng tin "📨 Đã giao cho … · FIN-xx". Nếu trong topic đã có session bằng `/acp spawn`, tin sẽ đi theo session đó như trước.
- **Paperclip → Telegram:** mỗi comment của agent trên một issue được đẩy về:
  1. topic nơi issue được tạo, nếu issue sinh ra từ Telegram;
  2. nếu không, topic của agent;
  3. nếu agent chưa có topic thì về **General**.
- **Trả lời:** reply vào tin comment mà bot đẩy về thì nội dung reply thành comment trên đúng issue đó, và agent sẽ nhận được.
- Comment của người dùng hoặc của chính plugin không bị đẩy ngược lại, để tránh lặp.
- **General nhận tất cả hội thoại:** mỗi cuộc trao đổi trong topic agent đều có thêm một bản sao ở General:
  - tin hỏi của người dùng, dạng `🗨️ Tên → Agent · FIN-xx`;
  - tin trả lời tiếp (reply) gõ trong topic, dạng `🗨️ Tên · FIN-xx (trả lời)`;
  - câu trả lời của agent, dạng `💬 Agent · FIN-xx …`.

  Reply vào bản sao ở General cũng thành comment trên đúng task đó.

Lưu ý: khi bật `notifyOnIssueCreated`, mỗi task tạo từ topic còn sinh thêm một tin "Issue Created" ở General. Tắt option này nếu thấy thừa.

Lỗi khác có thể bỏ qua: `Watch check failed for company d8884f58…` (company FINA) là do job "check watches" chạy cho cả company chưa cấu hình plugin. Lỗi này không ảnh hưởng tới việc nhận tin nhắn.

## 1. Tạo bot Telegram

1. Chat với @BotFather, gõ `/newbot` và lưu lại **token** (dạng `123456:ABC…`).
2. Gõ `/setprivacy`, chọn bot vừa tạo rồi chọn **Disable**. Nếu bỏ bước này, bot không đọc được tin nhắn thường trong group.
3. Tạo group và thêm bot vào. Nên cấp quyền admin cho bot để nó gửi tin vào các topic.
4. Nếu muốn mỗi topic ứng với một project: vào Group settings → **Topics**, bật lên, rồi tạo các topic (ví dụ `SDLC`, `AI-Agent`, `Approvals`, `Errors`).

### Lấy chat id và topic id

Gửi một tin bất kỳ trong group (và trong từng topic), rồi chạy lệnh sau trong terminal (thay `<TOKEN>`):

```bash
curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates" | python3 -m json.tool
```

- `message.chat.id` là **chat id** của group. Đây là số âm, dạng `-100xxxxxxxxxx`.
- `message.message_thread_id` là **topic id** của topic chứa tin nhắn đó. Topic "General" không có trường này.
- `message.from.id` là **user id** Telegram của anh, dùng cho allowlist.

> Lưu ý: nếu plugin đã chạy và đang nhận tin (long-polling) thì `getUpdates` thường trả về rỗng. Khi đó hãy lấy id **trước** khi điền token vào plugin, hoặc dùng cách ở mục 4 (không cần biết topic id).

## 2. Lưu bot token thành secret

Plugin chỉ nhận **UUID của secret**. Nếu dán token thô vào thì plugin không chạy.

Instance này có hai company trùng tên "Finviet":

| Company | Prefix | UUID | Ghi chú |
| --- | --- | --- | --- |
| Finviet | FIN | `995eb019-f395-4162-a917-8331548686fd` | 6 agent, các project: AI-Agent, SDLC Pipeline, Finviet-Projects |
| Finviet | FINA | `d8884f58-b989-49cf-b1be-0f13f2c31582` | 1 agent, chưa có project |

Hướng dẫn này giả định dùng company **FIN**. Các cách tạo secret:

- **UI:** mở http://127.0.0.1:3100/FIN/company/settings/secrets, tạo secret tên `telegram-bot-token` với giá trị là bot token, lưu lại rồi copy **UUID**.
- **REST:**

  ```bash
  curl -X POST http://127.0.0.1:3100/api/companies/995eb019-f395-4162-a917-8331548686fd/secrets \
    -H "Content-Type: application/json" \
    -d '{"name":"telegram-bot-token","value":"<BOT_TOKEN>","provider":"local_encrypted"}'
  ```

  Trường `id` trong response chính là UUID cần dùng.

## 3. Cấu hình plugin

Mở http://127.0.0.1:3100/FIN/company/settings/instance/plugins, chọn **Telegram**. Trang settings của plugin nằm trong tab Telegram Settings.

| Trường | Giá trị | Bắt buộc |
| --- | --- | --- |
| `telegramBotTokenRef` | UUID secret ở bước 2 | Có |
| `defaultChatId` | chat id group, ví dụ `-1001234567890` | Nên có |
| `topicRouting` | `true` (đây là **công tắc bật/tắt**, không phải bảng map; việc map làm bằng lệnh ở mục 4) | Nếu dùng topic |
| `approvalsChatId` + `approvalsTopicId` | chat id + id topic "Approvals" | Không |
| `errorsChatId` + `errorsTopicId` | chat id + id topic "Errors" | Không |
| `escalationChatId` | chat id nhận escalation từ agent (Loop guard) | Nên có |
| `digestMode` / `digestTopicId` | `daily` + id topic nếu muốn nhận báo cáo tổng hợp | Không |
| `allowedTelegramUserIds` | user id của anh và team | **Nên đặt** |
| `allowedTelegramChatIds` | chat id của group | **Nên đặt** |
| `enableCommands`, `enableInbound` | giữ `true` (mặc định) | — |
| `paperclipBaseUrl` | để mặc định `http://localhost:3100` | — |

Bảo mật: bot có thể bị bất kỳ ai tìm thấy và nhắn trực tiếp. Nếu không đặt allowlist, người lạ có thể gọi `/create`, `/approve` hay reply vào issue. Vì vậy nên điền ít nhất `allowedTelegramChatIds`.

Sau khi lưu, nếu plugin chưa nhận cấu hình mới thì tắt plugin rồi bật lại trong Plugin Manager.

Nút duyệt approval và lệnh `/approve`: trên trang settings của plugin có mục **Board Access Connection**. Bấm **Connect board access** rồi duyệt yêu cầu. Bước này chỉ cần nếu instance yêu cầu xác thực; chế độ local_trusted thường không cần.

## 4. Thao tác trong group Telegram

Liên kết group với company. **Dùng UUID** thay cho tên, vì có hai company cùng tên "Finviet" và lệnh `/connect Finviet` sẽ chọn company đầu tiên khớp, có thể là company sai:

```
/connect 995eb019-f395-4162-a917-8331548686fd
```

Map topic với project. Cách đơn giản nhất là **gõ lệnh ngay trong topic đó**, không cần biết topic id:

```
/connect_topic SDLC Pipeline
```

Hoặc gõ ở bất kỳ đâu, kèm topic id ở cuối:

```
/connect_topic AI-Agent 42
```

Lưu ý tên lệnh là `connect_topic` với dấu gạch dưới, không phải `connect-topic`. Tên project phải khớp với tên project trong Paperclip.

Quản lý các mapping: `/topics list`, `/topics remove <project>`, `/topics clear`.

### Các lệnh có sẵn

| Lệnh | Tác dụng |
| --- | --- |
| `/create <tiêu đề>` | **Tạo task mới**. Nếu gõ trong topic đã map thì task được gắn vào project đó. Task được giao cho agent CEO; nếu company không có CEO thì task chưa có người nhận. |
| `/status`, `/issues`, `/agents` | Xem trạng thái, danh sách issue, danh sách agent |
| `/approve <id>` | Duyệt approval |
| `/acp …` | Spawn, xem trạng thái hoặc cancel session của agent |
| `/commands` | Tạo workflow tuỳ chỉnh |
| `/help` | Danh sách lệnh |

Khi agent làm việc, chờ duyệt hoặc gặp lỗi, plugin sẽ báo vào group hoặc topic tương ứng. **Reply** vào tin báo thì nội dung reply được gửi thành comment trên issue đó.

## 5. Kiểm tra nhanh

1. Gõ `/status` trong group. Bot phải trả lời bằng tên company FIN.
2. Gõ `/create Test telegram` trong topic SDLC. Kiểm tra issue mới xuất hiện trong project SDLC Pipeline.
3. Nếu bot không phản hồi, xem log server và trạng thái plugin:

```bash
curl -s http://127.0.0.1:3100/api/plugins/f307c0c1-f7c4-4d12-902a-2a079f9d7b17/health
```
