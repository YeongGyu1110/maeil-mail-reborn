// 매일 wrangler.toml의 crons 시각에 GitHub Actions의 메일 발송 워크플로(daily-mail.yml)를 실행한다.
// GitHub의 정기 실행(schedule)은 몇 시간에서 하루 가까이 늦게 돌아서 (#3) 시각은 여기서 정하고,
// 워크플로는 부르는 즉시 실행되는 workflow_dispatch로 부른다.

// GitHub가 잠깐 응답하지 못할 때를 대비해 몇 번 더 부른다. 그래도 안 되면 워크플로의 예비 정기 실행이 메운다.
// 응답만 실패하고 실제로는 실행돼서 두 번 돌더라도, send_mail.py가 이미 보낸 날짜는 다시 보내지 않는다.
const ATTEMPTS = 3;
const RETRY_DELAY_MS = 30_000;

export default {
  async scheduled(controller, env) {
    await dispatchMailWorkflow(env);
  },
};

export async function dispatchMailWorkflow(env, { wait = sleep } = {}) {
  const url = `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW_FILE}/dispatches`;
  const request = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      // GitHub API는 User-Agent가 없는 요청을 거절한다
      'User-Agent': 'maeil-mail-trigger',
    },
    // mode가 scheduled라야 테스트 발송이 아니라 정식 발송으로 돈다
    body: JSON.stringify({ ref: env.GITHUB_REF, inputs: { mode: 'scheduled' } }),
  };

  let failure;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(url, request);
    } catch (error) {
      failure = `요청 실패: ${error.message}`;
    }
    if (res?.ok) {
      console.log(`메일 발송 워크플로를 실행했습니다 (${attempt}번째 시도)`);
      return;
    }
    if (res) {
      failure = `GitHub 응답 ${res.status}: ${await res.text()}`;
      // 토큰이 틀렸거나 만료됐을 때(401, 403), 저장소나 워크플로 이름이 틀렸을 때(404), 입력값이 맞지 않을 때(422)는
      // 다시 불러도 같으므로 기다리지 않는다
      if (res.status < 500 && res.status !== 429) break;
    }
    console.warn(`${attempt}번째 시도 실패: ${failure}`);
    if (attempt < ATTEMPTS) await wait(RETRY_DELAY_MS);
  }
  // 예외를 던져야 Cloudflare 대시보드의 실행 기록에 실패로 남는다
  throw new Error(`메일 발송 워크플로를 실행하지 못했습니다. ${failure}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
