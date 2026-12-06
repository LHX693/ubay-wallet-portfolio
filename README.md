# Ubay Wallet — 商戶智慧錢包支付原型

## Product Context & Key Trade-offs｜產品情境與關鍵取捨

### 產品定位

Ubay Wallet 是面向商戶結帳與收款核對的智慧錢包支付原型，讓持有 **0 ETH** 的買家完成指定訂單，並讓商戶依驗證結果判定何時交付。核心流程包含代付授權、鏈上付款驗證、異常核對與一次履約。目前已在 mock 與本地鏈原型驗證關鍵流程；正式後端、Base Sepolia 與真實使用者成效仍待驗證。

產品優先回答「這筆轉帳是否付清這張訂單，商戶現在能否交付？」。買家端提供單筆轉帳意圖、代付說明與付款進度；商戶端呈現應收、實收、差額及判定證據，P0 範圍集中於結帳與履約閉環。

### 目標使用者與問題

| 使用者 | 要完成的事 | 產品回應 |
|---|---|---|
| 不熟悉 gas、持有 0 ETH 的買家 | 看懂付給誰、多少錢，以及是否還需要操作 | 簽署前顯示單筆轉帳意圖與「you pay 0 ETH」；提交後顯示等待／確認狀態，未決期間阻止再次簽署 |
| 負責收款與履約的商戶營運人員 | 分辨已提交、實際到帳與可交付，找出少付或重複付款 | 並列應收、實收、差額與驗證證據；只有 `PAID` 才產生一次履約，異常保留轉帳與稽核紀錄 |

### 從問題到驗證的思考鏈

| 階段 | 本專案的思考與選擇 |
|---|---|
| **問題** | 買家需要先準備 gas，商戶又不能把「已提交」當成「可交付」。這是本專案選擇處理的設計問題，尚無訪談資料證明其發生頻率 |
| **假設** | 代付能減少付款前置操作；可恢復的付款狀態及應收／實收證據，有機會降低重複付款與人工核對負擔。這些是待驗證假設 |
| **MVP 取捨** | 收斂到單筆 DEMOUSD 訂單、單一指定測試鏈與一次履約；先做零 ETH 支付和異常辨識，把多資產、補款與退款審批排除於本輪範圍 |
| **驗證** | 用本地鏈驗證付款、確認深度與重新整理後恢復；用 mock 驗證少付及第二筆付款的呈現。原型測試驗證行為，不等於已證明轉化率或營運收益 |
| **下一步** | 先補正式後端與故障恢復、核對 grace 邊界，再邀請目標買家及商戶操作原型；以流程完成、重試、人工核對與代付成本資料決定下一個投入 |

### 關鍵取捨

| 決策 | 原因與體驗取捨 | 目前落地範圍 |
|---|---|---|
| **以商戶訂單作為支付單位** | 固定買家、鏈、代幣、收款地址與金額，讓商戶能回答「這筆轉帳是否支付這張單」。單有交易 hash 或前端成功畫面不能觸發交付 | API 契約、前端與 mock 已實作；本地鏈模式會再查節點 receipt、UserOperation 結果及 Transfer logs |
| **後端中繼提交與代付授權** | 買家在本機簽署，後端保存並中繼同一筆 signed operation，集中處理呼叫白名單、狀態追蹤與可重試性；也將 provider 金鑰留在伺服器。代價是依賴服務可用性；代付不可用時不切換成買家自付 gas | mock 已有訂單匹配檢查與中繼流程。單筆 gas 費上限、全域預算預留／釋放、SQLite 持久化與 worker 租約是正式後端設計，**尚未實作** |
| **確認後才交付** | 用等待時間換取更可靠的履約依據。提交或打包成功先顯示 Confirming；內層操作失敗、重組或結果不明時，不能提早顯示 Paid | 本地鏈演示採 2 個確認並複查區塊 hash；Base Sepolia 的 5 個確認是設定與設計，尚無該網路端到端驗收 |
| **先保留異常證據，再由人工判斷** | 不把少付當成功，也不因第二筆付款再交付一次。避免自動補款或退款引入新的授權、資金流與錯誤處置問題 | 少付、重複付款等情境可在 mock 演示；P0 沒有補款、退款或人工解鎖按鈕，營運人員需在應用程式外處理。具操作角色、審批及出款能力的退款流程列為 P1 |

### 900 秒有效期與 120 秒寬限如何運作

- **訂單 TTL 預設 900 秒（15 分鐘）**，可設定 60–3600 秒；剩餘不足 60 秒時拒絕建立新的付款 attempt，降低剛開始簽署就到期的機率。已提交且結果未決的付款會繼續追蹤，不因倒數歸零便要求買家再付一次。
- **120 秒 grace 是收款時間判定的容錯，不是額外的下單或簽署時間。** 規格以轉帳的 `block_timestamp <= expiresAt + 120` 判定準時；代付簽章的有效期為 `min(now + 600, expiresAt + 120)`。這為最後時刻提交與上鏈延遲保留空間，同時限制訂單與代付授權的存活時間。
- **目前 mock 的邊界：** 已進入 `EXPIRED` 的訂單，之後收到匹配轉帳會列為 `LATE` 並轉入 `NEEDS_REVIEW`，不自動恢復為 `PAID`。正式 scanner 對 grace、到期與恢復順序的完整行為仍待真實 worker 實作及驗收。
- 訂單金額是建單時指定的 DEMOUSD 整數 base units；本原型沒有匯率報價或換匯鎖價機制。

### 異常案例：少付與第二筆付款

| 情境 | 系統如何判定 | 商戶要做的事 |
|---|---|---|
| `underpaid`：應收 10.00，實收 9.90 DEMOUSD | `NEEDS_REVIEW / UNDERPAID`，差額 −0.10，保留轉帳證據，**不交付**；不累加後續入款來自動補足 | 查核轉帳與聯絡買家，在應用程式外決定後續處置；P0 不自動補款或退款 |
| `second_payment`：已付清後又收到一筆匹配轉帳 | 原訂單維持 `PAID`，第二筆分類為 `DUPLICATE_AFTER_PAID`，顯示異常，**履約仍只有一次** | 審核額外付款並決定是否需要退款；P0 只呈現證據，不執行退款 |

> **實作與展示邊界：** 這是 testnet／本地演示，DEMOUSD 是無價值的虛構代幣。已包含錢包、商戶頁面、共用契約、合約、本地鏈模擬與記憶體 mock API。`services/api`、`services/worker` **目前只有規格 README，尚無正式後端實作**；mock 重新啟動會失去狀態。既有驗收證據僅涵蓋原型與本地鏈，未涵蓋正式後端或 Base Sepolia。

### 原型已驗證什麼，使用者成效還要驗證什麼

下表的原型證據來自既有[測試報告](docs/TEST_REPORT.md)，範圍為 mock／本地鏈；**右欄指標尚未量測**，未宣稱完成率提升、真實用戶採用或營收成果。

| 產品假設 | 可核對的原型證據 | 待真實使用者與營運驗證的指標 |
|---|---|---|
| 免準備 ETH 能讓付款更容易完成 | 本地鏈 E2E：買家 0 ETH 完成付款，確認後解鎖一次虛構商品 | 付款確認頁至 `PAID` 的完成率、各步流失、完成時間；測試時區分操作負擔與鏈上等待 |
| 恢復原付款能減少不必要的重試 | 本地鏈 E2E：Confirming 時重新整理，維持同一 attempt，未再次簽署 | 重試率、重複付款率、結果不明時再次付款的意圖與原因 |
| 可解釋的異常能幫助商戶核對 | mock E2E：少付不交付；第二筆付款保留異常，履約仍一次 | 人工異常率、每單核對時間、誤交付／重複交付事件；分開觀察少付與第二筆付款 |
| 代付可以成為可控的結帳成本 | 本地模擬記錄 paymaster deposit 減少與 gas 成本；正式預算控制仍待實作 | 單筆代付成本、每次成功履約的代付成本、代付拒絕率及拒絕原因；完成預算機制後再觀察額度使用情形 |

### 後續產品決策的依據

- **代付策略：** 完成正式費用上限與預算控制後，同時觀察付款完成率、代付拒絕原因及每次成功履約成本，再調整代付資格與額度。
- **等待體驗：** 分開記錄使用者操作時間與鏈上確認時間，檢查等待期間的退出、重試及狀態理解，據此改進進度提示；確認數的調整需另行評估鏈上最終性與誤交付風險。
- **異常自動化：** 分別統計少付及已履約後額外收款的頻率、核對耗時與處置風險，決定補款、退款審批的優先順序。實作前先定義操作角色、審批權限與出款流程。

## Product Walkthrough｜核心流程與畫面

以下使用倉庫既有截圖，展示正常支付與獨立的少付案例；少付畫面來自 mock，並非同一張正常付款訂單的後續狀態。

**1. 商店建單：** 買家選擇商品與付款帳戶，商戶建立具明確金額和到期時間的訂單。

![Demo Shop：選擇商品並建立支付訂單](docs/screenshots/merchant-shop-1280.png)

| 2. 錢包確認單筆轉帳與零 ETH 代付 | 3. 驗證後顯示收款完成並解鎖虛構商品 |
|---|---|
| <img src="docs/screenshots/wallet-review-390.png" width="330" alt="錢包付款確認：10.00 DEMOUSD，Ubay 代付 gas，買家支付 0 ETH"> | <img src="docs/screenshots/merchant-checkout-paid-390.png" width="330" alt="商戶收款頁：Paid，Dream Town Lantern 已解鎖"> |

**4. 商戶處理異常：** 少付案例並列應收 10.00、實收 9.90 與差額 −0.10；不交付，保留驗證與稽核時間線供人工查核。

![商戶少付審核：應收、實收、差額、轉帳證據及未交付原因](docs/screenshots/merchant-invoice-detail-review-1280.png)

## Business State Machine｜業務狀態機

這張圖描述**訂單**的五種狀態，與付款 attempt 的簽署、提交、失敗狀態分開。直接轉帳掃描目前由 timer mock 模擬；正式 receiving-address scanner 尚待實作。

```mermaid
stateDiagram-v2
    [*] --> AWAITING_PAYMENT: 商戶建單
    AWAITING_PAYMENT --> CONFIRMING: attempt 已提交
    CONFIRMING --> PAID: 匹配且足額準時的轉帳達確認數
    AWAITING_PAYMENT --> PAID: 掃描到已確認的足額準時轉帳
    CONFIRMING --> AWAITING_PAYMENT: attempt 已確認失敗且訂單未到期
    AWAITING_PAYMENT --> EXPIRED: 到期且無未決 attempt
    CONFIRMING --> EXPIRED: attempt 已確認失敗且訂單已到期
    AWAITING_PAYMENT --> NEEDS_REVIEW: 已確認的少付、多付或逾時入款
    CONFIRMING --> NEEDS_REVIEW: 已確認的少付、多付或逾時入款
    EXPIRED --> NEEDS_REVIEW: 已到期訂單收到匹配轉帳
    PAID --> PAID: 第二筆付款記錄異常，不再履約
    NEEDS_REVIEW --> NEEDS_REVIEW: 額外轉帳保留待人工查核
```

`PAID` 才建立履約；`NEEDS_REVIEW` 不自動交付或退款。錯誤代幣、付款人或收款地址的轉帳記為 `UNMATCHED_*`，不改變訂單狀態。`UNKNOWN` 是 attempt 狀態：訂單繼續顯示 `CONFIRMING` 並追蹤，不能據此開啟另一筆付款。

## Ownership & Delivery Scope｜角色與交付範圍

| 工作 | 角色 | 責任與可檢視的交付 |
|---|---|---|
| **產品定義與架構取捨** | **專案作者** | 定義目標情境、P0／P1 邊界、代付與履約原則，以及正常／異常付款的驗收條件；規格與決策見下方文件導航 |
| **實作** | **AI-assisted（Claude / Codex）** | AI 協助程式、介面、合約、mock、本地模擬與測試整合；保留 AI 協作揭露，各次實作以提交紀錄為準 |
| **整合與驗收** | **專案作者與 AI 協作** | 作者負責產品判讀與驗收標準，AI 協助串接、執行檢查與整理證據；[測試報告](docs/TEST_REPORT.md) 分別標示 mock、本地鏈、部分完成與尚未驗收的情境 |
| **正式後端** | **待實作** | `services/api`、`services/worker` 是保留的實作邊界，目前只有介面與行為規格，未宣稱由作者或 AI 完成 |

| 路徑 | 內容 | 現況 |
|---|---|---|
| `apps/wallet`、`apps/merchant` | 買家錢包、商店／結帳與商戶核對頁面 | 已有原型，可接 mock API |
| `packages/shared` | Zod API 契約、狀態列舉、BaseUnits、鏈設定與 typed client | 已實作，前後端共用契約 |
| `packages/mock-api` | 記憶體 API 與 worker 替身；timer 情境或本地鏈 poller | 已實作，非正式後端 |
| `packages/brand` | Design tokens、CSS 與標誌 | 已實作 |
| `contracts/`、`sim/` | DEMOUSD、VerifyingPaymaster、Anvil 與 Alto 本地模擬 | 已有實作及本地測試證據 |
| `e2e/`、`scripts/demo.mjs` | Playwright 端到端測試與演示啟動流程 | 已實作，驗證範圍見測試報告 |
| `services/api`、`services/worker` | Fastify＋SQLite API、reconciler／scanner／expirer | **規格已定義，程式尚未實作** |
| `docs/` | 產品設計、架構規格、驗收矩陣與截圖 | 用來檢視決策與證據；規格不代表功能已完成 |

## Documentation｜文件導航

| 想了解什麼 | 文件 |
|---|---|
| 使用者、畫面與互動原則 | [Product Design](docs/design/PRODUCT_DESIGN.md)、[Frontend Spec](docs/sections/03-frontend.md) |
| 代付授權、預算規則與鏈上驗證設計 | [Chain & Sponsorship](docs/sections/01-chain-and-sponsorship.md) |
| 訂單／attempt 狀態、資料模型、到期與對帳設計 | [Backend & Reconciliation](docs/sections/02-backend-and-reconciliation.md) |
| P0／P1 範圍、里程碑與風險 | [Development Plan](docs/DEVELOPMENT_PLAN_v0.3.md)、[Testing, Milestones & Risks](docs/sections/04-testing-milestones-risks.md) |
| 已驗證什麼、還缺什麼 | [Test Report & Acceptance Matrix](docs/TEST_REPORT.md) |
| 視覺驗收與更多畫面 | [Design QA Checklist](docs/design/DESIGN_QA_CHECKLIST.md)、[Screenshots](docs/screenshots/) |

## Technical Setup｜技術設定與啟動

> **Testnet only.** Chains 31337 (local anvil) and 84532 (Base Sepolia) are the only ones accepted
> (`assertTestnet` in `@ubay/shared` throws for anything else). **DEMOUSD is a fictional token with no
> value.** Keys in this repo are throwaway test keys. Do not use any of this with real funds.

Final decisions: EntryPoint v0.8 `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108` (configurable),
confirmations 2 on 31337 and 5 on 84532, invoice TTL 900 s, grace 120 s, checkout link
`http://localhost:5173/pay/<invoiceId>#<checkoutToken>`, the server relays submissions to the bundler.

Ports: wallet 5173, merchant 5174, API `API_PORT` (default 8787 for `pnpm dev:*`; **`pnpm demo` and `pnpm e2e` use 8788**), anvil 8545, Alto 4337.

## Quick start

### Prerequisites

- Node ≥ 22 (tested on 26.14) and pnpm 12 (`corepack enable`).
- Foundry (`anvil`, `forge`; tested 1.10.1). Scripts look in `~/.foundry/bin` first, then `PATH`.
- Free ports 8545, 4337, 5173, 5174 and the API port (8788 by default).
- For e2e only: `pnpm --filter @ubay/e2e exec playwright install chromium` (one-time download, no sudo needed on this box).

### Run the demo

```bash
pnpm install
pnpm demo          # local chain: anvil + Alto + contracts, mock API (chain mode) on :8788, wallet, merchant
# or
pnpm demo:mock     # no chain: timer-mode mock API on :8788, wallet (offline, labelled MOCK), merchant
```

`pnpm demo:mock` opens with a seeded week of Demo Shop history (14 invoices in every state, incl. review cases and two
open orders the wallet can pay; `MOCK_SEED=none pnpm demo:mock` starts empty). `pnpm demo` never seeds: its invoices are real on-chain.

`pnpm demo` starts the simulator if it is not already running. On first run it generates a throwaway
**TEST** buyer key in `sim/.state/demo-buyer.json` (git-ignored), mints 100 DEMOUSD to that key's
counterfactual smart account once per sim start, and starts the API, wallet and merchant. It then prints:

| URL | What |
|---|---|
| http://localhost:5174/shop | Demo Shop: create an order |
| http://localhost:5174/merchant | Merchant dashboard (invoice list, detail, audit) |
| http://localhost:5173/ | Ubay Wallet (buyer): smart account, 100.00 DEMOUSD, 0 ETH |
| http://127.0.0.1:8788 | Mock API (merchant key `demo_merchant_key`) |

What to click:

1. **Shop** → **Use demo buyer** (fills the seeded buyer's smart-account address) → **Pay with Ubay Wallet** on *Dream Town Lantern* (10.00 DEMOUSD).
2. On the checkout page → **Open in Ubay Wallet**. The review shows 10.00 DEMOUSD, "Sponsored by Ubay – you pay 0 ETH".
3. **Sign & Pay** → *Submitted* → *Confirming payment… x/2* → **Paid** (only after the API reports PAID).
4. Back on the checkout tab: *Paid – Dream Town Lantern unlocked* + unlock code. **Merchant dashboard**: expected 10.00, verified 10.00, difference 0.00, *Fictional item unlocked*.

In `pnpm demo:mock` use the **Demo controls** drawer (bottom right of the shop) to pick a scenario for the next
invoice: `underpaid`, `overpaid`, `late`, `revert`, `sponsor_denied`, `sponsor_unavailable`, `second_payment`, `slow`.

**Ctrl+C** stops everything the script started, including `pnpm sim:down` if it started the sim.

### Port 8787 note

The project's nominal API port is 8787, but on a machine where 8787 is already taken by something else, use
another port. `pnpm demo` and `pnpm e2e` default to **8788**. One variable moves everything:

```bash
API_PORT=8790 pnpm demo                      # mock API, wallet and merchant all follow
API_PORT=8790 pnpm dev:mock                  # manual dev: run each with the same API_PORT …
API_PORT=8790 pnpm dev:wallet
API_PORT=8790 pnpm dev:merchant
```

The apps derive `VITE_API_URL = http://localhost:${API_PORT}` (default 8787) in their `vite.config.ts`; an
explicit `VITE_API_URL` always wins.

### Point the apps at your own backend (`services/api`)

Run your API anywhere and set `VITE_API_URL` for both apps (it overrides `API_PORT`):

```bash
VITE_API_URL=http://localhost:9000 pnpm dev:wallet
VITE_API_URL=http://localhost:9000 VITE_MERCHANT_KEY=<your merchant key> pnpm dev:merchant
# local chain: keep the sim running (pnpm sim:up) and fund the wallet's account:
pnpm --filter @ubay/sim seed-buyer --account <smart account shown on the wallet home>
```

Your backend must implement the contract in `@ubay/shared` (zod schemas; see `services/api/README.md`):
`POST /invoices`, `GET /invoices/:id`, `GET /invoices/:id/status` (ETag/304), `POST /invoices/:id/attempts`,
`GET|PATCH /attempts/:id`, `POST /attempts/:id/submit` (the server relays to the bundler), `GET /merchant/invoices`,
`GET /merchant/invoices/:id`, `GET /health`, and CORS for `http://localhost:5173` and `:5174`. Two endpoints the
wallet depends on beyond plain CRUD:

- **`POST /sponsor`** (`mode: "stub" | "final"`): policy checks, then sign `paymasterData` with the shared helper
  `import { signPaymasterData, getPaymasterStubData } from "@ubay/sim/paymasterSigner"` (same code the mock uses; sign
  *after* gas estimation, it covers every gas field). Denials return a `SponsorDenyCode` envelope.
- **`POST /bundler`**: a JSON-RPC proxy to your bundler for `eth_estimateUserOperationGas`,
  `pimlico_getUserOperationGasPrice` and receipt reads, adding the provider API key server-side. It must refuse
  `eth_sendUserOperation`. On the local chain the wallet talks to Alto directly (`VITE_BUNDLER_URL`, default from sim state).

The merchant's Demo controls appear only when the API answers the mock-only `GET /__mock/state`, so they stay
hidden against your backend (`VITE_DEMO_CONTROLS=true|false` forces them). For Base Sepolia set `VITE_CHAIN=baseSepolia`
plus the `VITE_*` addresses (see `apps/wallet/.env.example`).

### Checks and tests

```bash
pnpm check         # every package: typecheck (+ test + build where applicable), brand contrast, then forge test
pnpm e2e           # Playwright: starts `pnpm demo` → chain specs, then `pnpm demo:mock` → mock specs; stops both
pnpm --filter @ubay/mock-api smoke:chain        # scripted API run on the local chain (needs pnpm sim:up)
pnpm sim:up && pnpm --filter @ubay/sim sim:pay-demo && pnpm sim:down   # chain-only smoke, no API
```

Results and the acceptance matrix are in [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md); screenshots in `docs/screenshots/`.

Environment keys are listed (names only) in `.env.example`. Copy it to `.env`; `.env` is git-ignored.

## Scripts

| Root script | Does |
|---|---|
| `pnpm demo` / `pnpm demo:mock` | Full local demo (chain / timer mock); see Quick start |
| `pnpm check` | `check` in every workspace package (typecheck && test && build where they apply), then `forge test` in `contracts/` |
| `pnpm e2e` | Playwright suite against freshly started demos (`e2e/run.mjs`) |
| `pnpm build` / `typecheck` / `test` | the corresponding script in every package |
| `pnpm lint` | currently the strict typecheck (no ESLint yet: TypeScript 7 has no JS API for typescript-eslint) |
| `pnpm sim:up` / `pnpm sim:down` | local anvil + Alto + contracts (see `sim/README.md`) |
| `pnpm dev:mock` / `dev:wallet` / `dev:merchant` | individual dev servers (`API_PORT` applies to all three) |

Per package, use `pnpm --filter <pkg> check` (not `pnpm --filter <pkg> typecheck test build`: pnpm forwards the extra
words to `tsc` as arguments).

**Toolchain (one set for all packages):** TypeScript 7.0.2, Vitest 5.1.2, Vite 7.3.8, `@types/node` 26.6.11, tsx 4.23.15,
Playwright 1.65.1. The apps were moved up from TS 5.9 / Vitest 3 because the root, `@ubay/shared` and `@ubay/mock-api`
already ran on TS 7 / Vitest 5 and Vite 7.3.8 was already the Vite that Vitest 5.1.2 resolves, so the apps needed no bundler change.
Downgrading the root would have meant re-validating the shared contract package and the mock API.
The only incompatibility was jest-dom's matcher typings for Vitest 5 (`apps/*/src/test/jest-dom-vitest.d.ts`).

Workspace packages consume `@ubay/shared` as TypeScript source (`exports` → `src/index.ts`), which works
with Vite, Vitest and `tsx`. Plain `node` needs `pnpm build` (the `publishConfig` points at `dist/`).
