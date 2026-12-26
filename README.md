# 封書 — バラのシーリング付き暗号レター（封印用）

合言葉を使って本文・差出人・封緘日時・便箋テーマ・ワックス色・同封写真（任意）をブラウザ内（Web Crypto API: PBKDF2-SHA-256 + AES-256-GCM + `deflate-raw` 圧縮）で暗号化し、リアルなバラのシーリングワックス付き白封筒へ効果音つきで封をするサイトです。

- 公開URL: https://encryption.www-co-jp.com/
- 開封サイトURL: https://decryption.www-co-jp.com/
- 合言葉・差出人は端末の `localStorage` に保存され、次回アクセス時に自動で読み込まれます。
- 封をすると `https://decryption.www-co-jp.com/#ROSE2...` 形式の開封リンクをクリップボードへ自動コピーし、開封リンクと暗号文のそれぞれにコピーボタンを表示します。
- 効果音の出典・ライセンス（CC0）は [CREDITS.md](./CREDITS.md) を参照してください。
