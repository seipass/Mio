# Mio（ミオ）

あなた自身のPCを母艦として稼働し、PC・スマートフォンの両方から使える **個人専用パーソナルAIアシスタント＆スペースプラットフォーム** です。

- **単一の対話窓口**: 常に「Mio」という1人の相棒と自然に会話するだけ。内部のサブエージェントやツール呼び出し・JSONはチャット上に見せません。
- **スペース（専用ミニWebアプリ）**: 「家計簿を作って」「英語の単語帳が欲しい」と頼むだけで、専用UIと隔離SQLite DBを持つミニアプリを生成・改修・スナップショット管理できます。
- **記憶と人格**: `SOUL.md`（AI編集不可）・`MEMORY.md`・`IDENTITY.md` をローカルMarkdownとして管理し、設定画面からも編集できます。
- **実作業と自動化（Phase 2 / 3）**:
  - 一般PC作業サブエージェント（承認ポリシー切替・許可ディレクトリ制限つき）
  - 使い捨てブラウザ操作サブエージェント（既存ブラウザCDP連携・専用タブ・認証時のユーザー引き継ぎ）
  - 単発／定期スケジュール実行、スペース内イベントトリガー、外部連携Webhook基盤

---

## 必要環境

- **Node.js** `>= 22.13.0`（推奨: Node.js 24 LTS、`node:sqlite` を追加依存なしで利用）
- **npm** `>= 10`

---

## クイックスタート

### 1. 依存インストール・ビルド・起動（本番構成）

```bash
npm install
npm run build
npm run start
```

起動後、ブラウザで `http://127.0.0.1:3100` を開きます。
初回アクセス時に本人専用パスワードを設定すると利用を開始できます。

> AIプロバイダ（Gemini / Anthropic Claude / OpenAI / OpenAI互換）のAPIキーは、ログイン後の **設定 → AIモデル** から登録できます。

### 2. 開発モード（サーバー + Vite UI 同時起動）

```bash
npm run dev
```

- サーバー: `http://127.0.0.1:3100`
- Web UI（Vite Dev）: `http://localhost:5173`（`/api`・`/spaces-sandbox`・`/sdk` はサーバーへプロキシ）

### 3. 型チェック・テスト

```bash
npm run typecheck
npm test
```

### 主な環境変数（任意）

| 変数名 | 既定値 | 説明 |
|---|---|---|
| `PORT` | `3100` | サーバー待受ポート |
| `HOST` | `127.0.0.1` | サーバー待受アドレス |
| `MIO_DATA_DIR` | `./data` | DB・記憶MD・スペース保存先 |

---

## 既存ブラウザ連携（CDP設定）

ブラウザ操作機能は、Chrome / Chromium の **Chrome DevTools Protocol（既定: `http://127.0.0.1:9222`）** 経由で接続します。

Mio専用プロファイルでリモートデバッグを有効にして起動してください（`127.0.0.1` のみに公開するため安全です）。

### Linux

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.config/google-chrome-mio"
```

### macOS

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/Library/Application Support/Google/Chrome-Mio"
```

### Windows (PowerShell / コマンドプロンプト)

```powershell
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\Google\Chrome-Mio"
```

起動後、Mioの **設定 → 安全性・承認ルール（またはブラウザ連携）** で接続ステータスを確認できます。
2段階認証・再ログイン・CAPTCHAが表示された場合、Mioは自動突破せずチャットから引き継ぎを案内します。

---

## 外出先からの安全なスマホアクセス & PWA

自宅PCで `HOST=127.0.0.1` のまま稼働させ、**暗号化されたプライベートトンネル** 経由でアクセスすることを強く推奨します（ルーターのポート開放は不要です）。

### 方法A: Tailscale（おすすめ・本人専用ネットワーク）

1. 自宅PCとスマートフォンに Tailscale をインストールし、同じアカウントでログイン。
2. 自宅PCでHTTPS公開（Tailscale Serve）を有効化：
   ```bash
   tailscale serve https / http://127.0.0.1:3100
   ```
3. 表示された `https://<machine>.<tailnet>.ts.net` にスマホからアクセス。

### 方法B: Cloudflare Tunnel

1. `cloudflared` をインストールし、任意のドメインへトンネル作成：
   ```bash
   cloudflared tunnel --url http://127.0.0.1:3100
   ```
   永続運用する場合は Named Tunnel + Cloudflare Access（本人メール認証など）を併用するとさらに安全です。

### スマホでのPWAインストール

- **iOS (Safari)**: 共有ボタン → **「ホーム画面に追加」**
- **Android (Chrome)**: メニュー → **「アプリをインストール」**

Mioは設計上スマホ／PCへのプッシュ通知を行わないため、アプリを開いたときに静かに報告を確認できます。

---

## ディレクトリ構成

```text
Mio/
├── packages/
│   ├── shared/      # 共通TypeScript型・APIルート・バリデータ
│   └── space-sdk/   # スペース用サンドボックスSDK・共通デザイントークン
├── apps/
│   ├── server/      # Mioハーネス・SQLite・オーケストレーター・HTTP/SSEサーバー
│   └── web/         # React + Vite レスポンシブPWAクライアント
├── defaults/        # 初期人格MD（SOUL/IDENTITY/MEMORY）・サブエージェント指針・Skill群
└── SPEC.md          # プロダクト＆アーキテクチャ仕様書
```
