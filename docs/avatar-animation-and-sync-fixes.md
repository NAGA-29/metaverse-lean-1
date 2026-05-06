# アバター歩行モーションと同期修正メモ

## 背景

読み込んだGLB/GLTFアバターに歩行モーションを割り当てたい、という要望から対応を開始した。
将来モーション追加や差し替えをしやすくするため、アニメーション再生処理はプレイヤー本体とは別ファイルに分離した。

## 発生した問題

### 1. 読み込んだアバターのモーションが再生されない

既存の `avatarModelLoader.js` はGLTF内の `animations` を返していたが、`LocalPlayer` と `RemotePlayerManager` 側で使っていなかった。
そのため、モデル読み込み自体はできても歩行モーションは再生されなかった。

### 2. 相手からモデルとモーションが見えなくなる

歩行アニメーション対応後、相手側で一瞬初期モデルが見えたあと、カスタムモデルが見えなくなる症状が出た。
原因候補として、歩行名が見つからない場合に先頭アニメーションクリップを自動再生していた点があった。

GLTFによっては先頭クリップが歩行ではなく、モデルrootの位置・回転・スケールを変更する可能性がある。
その場合、正規化済みのモデルが見えない場所や極端なサイズへ動いてしまう。

また、読み込んだモーションやモデルによっては停止中の姿勢がT-poseになることがあった。
これは待機モーションが無い、またはT-pose/rest/bind系クリップを通常モーションとして扱ってしまう場合に起きる。

### 3. WebSocketが `Max payload size exceeded` で切断される

サーバーログに以下のようなエラーが出ていた。

```text
WebSocket error for <userId>: Max payload size exceeded
Player disconnected: <userId>
```

原因は、通常の `players` 移動同期メッセージにアバター本体のData URL一式が含まれていたこと。
移動更新のたびに巨大なJSONを全員へ配信していたため、WebSocketのpayload上限を超えて接続が切断されていた。
当時のWebSocket受信上限は `MAX_AVATAR_PAYLOAD_BYTES + 1MB` で、`MAX_AVATAR_PAYLOAD_BYTES` が `8MB` だったため、実質 `9MB` だった。

## 修正内容

### モデル前後反転設定

読み込んだモデルによっては、アプリ側が想定する正面方向とモデルの正面方向が180度ずれる場合がある。
そのため、アバター設定パネルに `前後を反転` チェックボックスを追加した。

この設定はローカル表示だけでなく、アバターpayloadの `settings.flipForward` としてサーバーへ送る。
相手側も同じ設定を受け取り、モデルrootをY軸180度回転して表示する。
後続修正で、前後反転はアニメーション対象のモデルrootではなく外側の表示用 `Group` に適用する形へ変更した。
これにより、`AnimationMixer` のroot transform復元と前後反転が干渉しない。

実装箇所:

- `client/index.html`: 設定UIを追加
- `client/src/ui/avatarUploadPanel.js`: チェック状態をアップロード時と変更時に通知
- `client/src/main.js`: 設定をpayloadへ反映し、変更時に再送
- `client/src/player/localPlayer.js`: ローカルモデルの前後反転を適用
- `client/src/player/remotePlayer.js`: 受信した設定でリモートモデルの前後反転を適用
- `server/server.js`: `settings.flipForward` を検証済みavatar payloadに保持

### アニメーション再生処理の分離

`client/src/player/avatarAnimationController.js` を追加した。

主な責務:

- `THREE.AnimationMixer` の生成と更新
- 歩行クリップの選択
- 移動中だけ歩行アニメーションを再生
- アバター差し替え時のmixer破棄

歩行クリップは `walk`, `walking`, `run`, `running`, `move`, `locomotion`, `歩`, `走` などを名前から判定する。
該当名がない場合、アニメーションが1本だけならそれを使い、複数ある場合は勝手に先頭を再生しない。
`tpose`, `t-pose`, `bind`, `rest`, `reference` などの名前を含むクリップは自動再生候補から外す。

停止中の姿勢については、`idle`, `stand`, `standing`, `wait`, `breath`, `待機`, `立` などの待機クリップを優先して再生する。
待機クリップが無い場合は、共通的なhumanoid bone名をもとに上腕を少し下げ、T-poseより自然なA-pose寄りにするfallbackを入れた。

### モデルroot transformの保護

`AnimationMixer.update()` 後に、読み込み時に正規化したモデルrootの位置・回転・スケールを復元するようにした。
これにより、アニメーションクリップがroot transformを含んでいても、モデル全体が消える・サイズが崩れる問題を抑える。

### ローカル/リモートプレイヤーへの適用

`client/src/player/localPlayer.js`:

- `setAvatarObject(object, animations)` でアニメーションも受け取るよう変更
- 移動入力があるときに `setWalking(true)` を呼ぶ
- 毎フレーム `AvatarAnimationController.update(deltaSeconds)` を呼ぶ

`client/src/player/remotePlayer.js`:

- リモートアバター読み込み時にアニメーションコントローラーを生成
- 補間前の現在位置と目標位置の差から移動中か判定
- リモートプレイヤー削除・アバター差し替え時にmixerを破棄

`client/src/main.js`:

- アバター読み込み結果の `animations` を `LocalPlayer` に渡す
- `frameDelta` をローカル/リモート更新へ渡す

### アバター同期プロトコルの軽量化

`server/rooms.js`:

- `getPlayersData()` から巨大な `avatar` 本体を除外
- `avatarVersion` だけを通常のplayers同期に残す
- 既存アバターを送るための `getAvatarUpdates()` を追加

`server/server.js`:

- アバター本体は `type: "avatar"` の専用メッセージで配信
- 新規接続者には既存プレイヤーのアバターを個別に送信
- アバターpayload検証上限を `8MB` から `32MB` に拡張
- WebSocketの `maxPayload` は `9MB` から `33MB` に拡張
- 上限値は環境変数で変更できるようにした

`server/.env` で設定できる環境変数:

- `MAX_AVATAR_PAYLOAD_MB`: アバターpayload全体の検証上限。未指定時は `32`
- `MAX_AVATAR_FILE_MB`: アバター内の1ファイルあたりの検証上限。未指定時は `24`
- `MAX_AVATAR_FILES`: アバターpayload内の最大ファイル数。未指定時は `32`
- `WEBSOCKET_MAX_PAYLOAD_MB`: WebSocketの `maxPayload`。未指定時は `33`

`server/.env.example` を追加し、`server/.env` はgit管理しない。
Node 22の `--env-file-if-exists=.env` を使うため、追加のdotenv依存は不要。
`.env` が無い場合はコード側のデフォルト値で起動する。

`server/.env` の例:

```dotenv
PORT=3001
HOST=0.0.0.0
MAX_AVATAR_PAYLOAD_MB=64
MAX_AVATAR_FILE_MB=48
MAX_AVATAR_FILES=32
WEBSOCKET_MAX_PAYLOAD_MB=65
```

`client/src/network/socket.js`:

- `type: "avatar"` メッセージを受信してユーザーIDごとにキャッシュ
- 軽量な `players` snapshot に既知のアバター情報を合成して既存の描画経路へ渡す
- 退出済みプレイヤーのアバターキャッシュを削除

## 確認結果

以下を確認済み。

```bash
cd client
npm run build
```

```bash
cd server
node --check server.js
```

どちらも成功した。

## 注意点

サーバー側の修正は、実行中のサーバープロセスを再起動しないと反映されない。

```bash
cd server
npm run dev
```

または:

```bash
cd server
npm start
```

アバターファイル自体に歩行モーションが含まれていない場合、今回の仕組みだけでは歩行再生はできない。
将来的に別ファイルの歩行モーションを読み込む場合は、リターゲット処理を追加する必要がある。
