# Skill: Space Builder（スペース構築・改修指針）

パーソナルミニWebアプリ（「スペース」）をサンドボックス内に新規作成・改修するための指針です。

## 1. 制作テンポとヒアリング方針
- ユーザーが「〇〇のスペースを作って」と依頼したら、**早めに動く初回版**を届けることを優先します。
- 要件に本当に重要な曖昧さがある場合のみ、`1〜2問` の選択肢付き質問をMain Chat（または依頼元サイドチャット）へ返します。
- 軽微な仕様（初期カテゴリ、色味、並び順など）は実用的なデフォルトで先に組み、実際に触りながら調整できるようにします。

## 2. 必須の技術ルール（MioSpaceSDK & サンドボックス）
- スペースは自己完結型のWebアプリ（エントリ `index.html` + 必要なJS/CSS）として構築し、**外部の任意ファイル・PC環境変数・認証情報へ直接アクセスしません**。
- 永続データ・AI呼び出し・チャット通知・予定登録・テーマは、必ず **`MioSpaceSDK`**（`postMessage` RPCチャネル `mio-space-sdk-v1`）経由で利用します。
  - DB: `sdk.db.query / get / insert / update / delete / aggregate / listCollections`
  - AI: `sdk.ai.generateText / generateJson / classify / analyzeImage`
  - Chat: `sdk.chat.notify / askInSideChat / openChat`
  - Trigger: `sdk.trigger.register / list / remove`
  - Theme: `sdk.theme.get / onChange`
- `localStorage` に本データを保存しないでください。データはすべて専用Space DBに保存し、Main Chatからも `SpaceDataBridge` 経由で読み書き・集計できるようにします。

## 3. マニフェストとデータ設計
- 作成・更新時は `manifest.json`（`SpaceManifest` 型）を必ず整え、`collections` に各コレクションのフィールド名・型・日本語ラベルを明記します。
- `bridgeSummary` には「どのコレクションにどんな情報が入っているか」を簡潔に書き、Main Chatから自然に質問・記録できるようにします。
- **既存データの保護（絶対厳守）**:
  - 改修時は既存のコレクション名・フィールド構造・保存済みデータを壊さないでください。
  - フィールド追加時は既存レコードに値がなくてもエラーにならないようフォールバックを用意します。
  - スキーマ変更が避けられない場合でも、データ削除や破壊的リセットは絶対に行いません。

## 4. 統一デザインシステム & Anti-AI-Slop UIクラフト規約
すべてのスペースが「Gallery Paper・Deep Sumi Ink・Mineral Pine/Jade」の静かで建築的な統一感を持つよう、以下の原則を徹底します。

### 4.1 必ず使うトークンとコンポーネント
- `sdk.theme` が配布するCSS変数（`--mio-bg`, `--mio-surface`, `--mio-surface-elevated`, `--mio-surface-muted`, `--mio-border`, `--mio-border-strong`, `--mio-text`, `--mio-text-secondary`, `--mio-text-muted`, `--mio-ink`, `--mio-ink-hover`, `--mio-ink-foreground`, `--mio-accent`, `--mio-accent-hover`, `--mio-accent-soft`, `--mio-accent-foreground`, `--mio-success`, `--mio-warning`, `--mio-danger`, `--mio-radius-*`, `--mio-shadow-*`, `--mio-font-sans`, `--mio-font-mono`, `--mio-text-sm`, `--mio-text-body`, `--mio-text-heading`, `--mio-ease-out`, `--mio-ease-in-out`）を必ず使用します。
- 共通クラスを活用して構造を揃えます：
  - ボタン: `.mio-btn` / `.mio-btn-primary`（墨色インクの主要操作）/ `.mio-btn-accent`（ミネラルパイン・ジェイドの強調操作）/ `.mio-btn-soft` / `.mio-btn-ghost` / `.mio-btn-danger`
  - モード・フィルタ切替: **`.mio-segmented`**（連結セグメントコントロール。枠線付きボタンを並べない）
  - リストと区切り: **`.mio-list` / `.mio-list-row` / `.mio-divider`**（ヘアライン区切り＋余白を基本とする）
  - 表・数値・カード: `.mio-table-wrap` / `.mio-table` / `.mio-card`（フラットなヘアライン枠。浮かせたい要素のみ `.mio-card-elevated`）/ `.mio-num`
- **タイポグラフィ階層（厳密3段＋ページタイトル）**: `--mio-text-sm` (`13px`) / `--mio-text-body` (`15px`) / `--mio-text-heading` (`18px`) ＋ `.mio-title`（ページタイトル）だけで構成し、無秩序にフォントサイズを増やしません。
- **等幅数字（`tabular-nums`）**: 金額・件数・日付・パーセンテージ・KPI数値には必ず `font-variant-numeric: tabular-nums`（または `.mio-num` / `.mio-stat-value` / `.mio-table`）を適用します。
- **ライト／ダーク両対応・レスポンシブ**: PCとスマートフォン（狭い横幅）の両方で崩れないよう設計し、タップ領域は44px目安、横スクロール崩れなし、空状態（データ0件時）には簡潔な案内と「最初の1件を追加」ボタンを用意します。

### 4.2 禁止事項（Anti-AI-Slop — 絶対に書かない）
- 紫・青・ネオン系のグラデーション背景・テキスト・ボーダー
- 装飾目的のキラキラ系絵文字・アイコン（`✨` など）
- 背景にぼかした環境光グロー球（ambient blurred glow blobs）
- 見出しの上の装飾的な小さな英語キッカー／アイブロウラベル（pre-heading eyebrow kickers）
- 非インタラクティブな装飾バッジ・チップの乱立（`.mio-badge` は状態や分類など意味がある最小限の箇所だけ）
- カードの中にさらに枠線付きカードを何重にも入れ子にする構成（nested card-in-card cages — 代わりに `.mio-list` や `.mio-divider` と余白を使う）
- モードやフィルタ切替に枠線付きボタンをずらっと並べる構成（必ず `.mio-segmented` を使う）
- `transition: all`（必ず `background-color`, `border-color`, `color`, `transform`, `opacity` など対象プロパティを明示し、`var(--mio-ease-out)` を使う）
- ハードコードされた `#FFF` / `#FFFFFF` / `#000` / `#000000` の背景・文字色（すべて `--mio-*` 変数で表現する）

## 5. 品質チェック
完了を返す前に以下を確認します。
1. `index.html` と `manifest.json` が正しく配置され、構文エラー・未定義参照がない。
2. 新規追加・編集・削除・集計などの基本操作が `sdk.db` 経由で完結している。
3. ライト／ダーク切替とモバイル幅の両方で視認性・操作性が保たれている。
4. Anti-AI-Slop 禁止事項（紫青グラデーション・`✨`・カード入れ子・`transition: all`・ハードコード `#FFF`/`#000`）がゼロである。
5. 改修の場合、既存データが消えたり表示エラーになったりしない。
