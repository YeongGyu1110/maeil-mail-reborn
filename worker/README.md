# 메일 발송 시각 맞추기 (Cloudflare Worker)

GitHub Actions의 정기 실행은 몇 시간에서 하루 가까이 늦게 돈다 (#3).
그래서 매일 오전 7시(한국 시간)에 이 Worker가 GitHub API로 메일 발송 워크플로(`daily-mail.yml`)를 바로 실행한다.
Worker가 실패한 날은 워크플로의 예비 정기 실행(07:37 예약)이 늦게라도 메운다.

## 처음 설정

1. GitHub 토큰을 만든다: Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token
   - Repository access: Only select repositories → `maeil-mail-reborn`
   - Permissions → Repository permissions → **Actions: Read and write** (나머지는 건드리지 않는다)
2. 이 폴더에서 Cloudflare에 로그인하고 배포한 뒤, 토큰을 비밀값으로 넣는다

   ```
   cd worker
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put GITHUB_TOKEN
   ```

## 확인

- Actions 탭에 매일 07:00쯤 `workflow_dispatch`로 실행된 기록이 생긴다
- Cloudflare 대시보드 → Workers & Pages → `maeil-mail-trigger` → Logs에서 실행 결과를 본다

## 바꿀 때

- **토큰이 만료되면** 새로 만들어 `npx wrangler secret put GITHUB_TOKEN`을 다시 한다. 만료된 동안은 예비 정기 실행이 늦게 보낸다
- **발송 시각을 바꾸면** `wrangler.toml`의 `crons`(UTC)와 `daily-mail.yml`의 `MAIL_TIME`(한국 시간)을 함께 바꾸고 `npx wrangler deploy`를 다시 한다
