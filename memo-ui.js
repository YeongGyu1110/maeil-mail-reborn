// 질문 화면의 메모 보기와 메모 편집기. 저장·불러오기는 memo-core.js가 하고, 여기서는 화면만 다룬다.
// - createMemoPanel: 패널에서 메모를 마크다운으로 보여 주는 화면 ('편집'을 누르면 같은 패널이 편집기로 바뀐다)
// - createMemoEditor: 작성 / 미리보기, 서식 버튼, 단축키, 목록 이어 쓰기를 갖춘 편집기 (꼬리의 '+3 −1' 버튼으로 변경 사항을 본다)
// - renderMemoDiff: 저장한 메모와 지금 글의 바뀐 줄 (편집기의 변경 사항 보기, 커밋 창)
// - openCommitDialog: GitHub에 커밋하기 전에 커밋 메시지를 정하는 창
import { MEMO_MAX, loadMarkdown, renderMarkdown, normalizeMemo } from './memo-core.js';
import { joinParts, diffMemo } from './memo-merge.js';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = IS_MAC ? '⌘' : 'Ctrl'; // 단축키 안내에 쓰는 이름 (질문 화면의 확인 창도 쓴다)

// Ctrl(맥은 Cmd)+글자 단축키인지. 한글 입력 상태에서는 key가 'ㄴ'처럼 자모로 오므로 눌린 자판 자리(code)로도 본다
const isShortcut = (e, letter, { shift = false } = {}) => (e.ctrlKey || e.metaKey) && e.shiftKey === shift && !e.altKey
  && (e.key.toLowerCase() === letter || e.code === `Key${letter.toUpperCase()}`);
const isPreviewToggle = (e) => isShortcut(e, 'p', { shift: true });
const isToolbarKey = (e) => e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'F10' || e.code === 'F10');

const icon = (body, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const CLOSE_ICON = icon('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'); // 패널 머리의 닫기 (메모 보기, 편집기)

// 마크다운을 그린다. 파서를 받지 못하면 원문을 줄바꿈 그대로 보여준다
async function paint(container, text) {
  try {
    await loadMarkdown();
    renderMarkdown(container, text);
    container.classList.remove('is-plain');
  } catch (err) {
    console.error(err);
    container.textContent = text;
    container.classList.add('is-plain');
  }
}

// ---------- 패널의 메모 보기 ----------
// 메모는 본문 아래가 아니라 패널(넓으면 옆, 좁으면 아래, 휴대폰은 전체 화면)에서 본다. 옆·아래 패널에서는 답변을 읽으면서
// 내 정리를 나란히 볼 수 있다.
// 편집기와 같은 머리를 쓰고, '편집'을 누르면 화면이 같은 패널을 편집기로 바꾼다. 저장하면 다시 이 화면이 된다.
// 머리(제목, 편집, 닫기) · 메모 전체(접지 않고 패널 안에서 넘긴다) · 꼬리(저장 시각 등, 화면이 그려 넘긴다)

let panelCount = 0;

export function createMemoPanel({ title = '메모', subtitle = '', onEdit = () => {}, onClose = () => {} } = {}) {
  const uid = ++panelCount;
  const el = document.createElement('section');
  el.className = 'memo-panel';
  el.setAttribute('aria-labelledby', `memo-panel-title-${uid}`);
  el.innerHTML = `
    <div class="memo-editor-head">
      <p class="memo-editor-title" id="memo-panel-title-${uid}" tabindex="-1"></p>
      <span class="memo-editor-sub"></span>
      <div class="memo-panel-actions">
        <button type="button" class="btn btn-sm btn-soft" data-action="panel-edit">
          ${icon('<path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>', 13)}
          편집
        </button>
        <button type="button" class="btn btn-sm btn-icon memo-close-btn" data-action="panel-close" aria-label="닫기" title="닫기 (Esc)">
          ${CLOSE_ICON}
        </button>
      </div>
    </div>
    <div class="memo-panel-body">
      <div class="memo-panel-content memo-md"></div>
    </div>
    <div class="memo-panel-foot"></div>`;
  const heading = el.querySelector('.memo-editor-title');
  const content = el.querySelector('.memo-panel-content');
  const foot = el.querySelector('.memo-panel-foot');
  heading.textContent = title;
  el.querySelector('.memo-editor-sub').textContent = subtitle;

  let shown = null; // 지금 그린 글 (같은 글이면 다시 그리지 않는다)

  el.addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'panel-edit') onEdit();
    else if (action === 'panel-close') onClose();
  });

  // 편집기처럼 Esc로 닫는다 (패널 안에 포커스가 있을 때)
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  });

  return {
    el,
    // footNode: 메모 아래 한 줄 (저장 시각, GitHub 상태). 화면이 메모 자리와 같은 것을 만들어 넘긴다.
    // 꼬리를 바꾸면 그 안에서 누른 버튼(예: '올리기')이 사라져 포커스가 페이지 처음으로 튕긴다. 그래서 새 꼬리의 같은 버튼으로,
    // 그 버튼이 없어졌으면(올리기에 성공했으면) 패널 머리로 포커스를 옮긴다
    update({ text, footNode = null }) {
      if (text !== shown) {
        shown = text;
        paint(content, text);
      }
      const focused = foot.contains(document.activeElement) ? document.activeElement : null;
      foot.replaceChildren(...(footNode ? [footNode] : []));
      if (!focused) return;
      const action = focused.dataset.action;
      const same = action ? foot.querySelector(`[data-action="${action}"]`) : null;
      (same || heading).focus({ preventScroll: true });
    },
    // 패널을 열거나 저장한 뒤 포커스를 둘 곳: 패널 머리. 키보드로 쓰는 사람도 같은 자리에서 이어 간다 (누르는 곳은 아니다)
    focus() {
      heading.focus({ preventScroll: true });
    },
  };
}

// ---------- 메모 편집기 ----------

const PREVIEW_DELAY = 120;
const CHANGES_DELAY = 200; // 쓰는 동안 꼬리의 바뀐 줄 수를 다시 세는 간격 (긴 메모를 크게 고치면 비교가 잠깐 걸린다)

const FORMATS = [
  { name: 'heading', label: '제목', icon: icon('<path d="M6 4v16"></path><path d="M18 4v16"></path><path d="M6 12h12"></path>') },
  { name: 'bold', label: `굵게 (${MOD}+B)`, icon: icon('<path d="M6 4h8a4 4 0 0 1 0 8H6z"></path><path d="M6 12h9a4 4 0 0 1 0 8H6z"></path>') },
  { name: 'code', label: '인라인 코드', icon: icon('<polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline>') },
  { name: 'link', label: `링크 (${MOD}+K)`, icon: icon('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>') },
  null,
  { name: 'ul', label: '글머리 목록', icon: icon('<line x1="9" y1="6" x2="21" y2="6"></line><line x1="9" y1="12" x2="21" y2="12"></line><line x1="9" y1="18" x2="21" y2="18"></line><circle cx="4" cy="6" r="1"></circle><circle cx="4" cy="12" r="1"></circle><circle cx="4" cy="18" r="1"></circle>') },
  { name: 'ol', label: '번호 목록', icon: icon('<line x1="10" y1="6" x2="21" y2="6"></line><line x1="10" y1="12" x2="21" y2="12"></line><line x1="10" y1="18" x2="21" y2="18"></line><path d="M4 6h1v4"></path><path d="M4 10h2"></path><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"></path>') },
  { name: 'task', label: '할 일 목록', icon: icon('<rect x="3" y="5" width="6" height="6" rx="1"></rect><path d="m3 17 2 2 4-4"></path><path d="M13 6h8"></path><path d="M13 12h8"></path><path d="M13 18h8"></path>') },
  { name: 'quote', label: '인용', icon: icon('<path d="M17 6H3"></path><path d="M21 12H8"></path><path d="M21 18H8"></path><path d="M3 12v6"></path>') },
  { name: 'codeblock', label: '코드 블록', icon: icon('<path d="m10 9-3 3 3 3"></path><path d="m14 15 3-3-3-3"></path><rect x="3" y="3" width="18" height="18" rx="2"></rect>') },
];

let editorCount = 0; // 편집기마다 다른 id를 붙이려고 센다

// 저장된 메모가 있는데 작성 칸을 비우면 꼬리에 띄운다 (메모는 비운 채 저장해서 지운다. 따로 삭제 버튼을 두지 않는다).
// 단축키는 꼬리에 늘어놓지 않고 버튼에 마우스를 올리면 보인다 (저장·닫기·미리보기 버튼의 title)
const HINT_CLEARING = '비운 채 저장하면 메모를 지워요';

// 줄 앞 기호: 들여쓰기, 할 일, 글머리, 번호, 인용
const LIST_ITEM = /^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)([.)]) |> )/;
const LINE_PREFIX = {
  heading: { match: /^#{1,6}\s+/, strip: /^#{1,6}\s+/ },
  ul: { match: /^[-*+]\s+(?!\[[ xX]\])/, strip: /^([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/ },
  ol: { match: /^\d+[.)]\s+/, strip: /^([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/ },
  task: { match: /^[-*+]\s+\[[ xX]\]\s+/, strip: /^([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/ },
  quote: { match: /^>\s?/, strip: null },
};

// 괄호 자동 완성 · 선택 감싸기 (웹 이슈 #37):
// 여는 괄호를 치면 닫는 괄호를 함께 넣고, 글을 골라 둔 채 괄호·따옴표·강조 기호를 치면 고른 글을 그 짝으로 감싼다.
// 따옴표와 강조 기호는 홀로 쓰는 일이 많아(it's, 2*3, snake_case) 자동으로 닫지 않고 감쌀 때만 쓴다
const AUTO_CLOSE = { '(': ')', '[': ']', '{': '}' };
const SURROUND = { ...AUTO_CLOSE, '"': '"', "'": "'", '`': '`', '*': '*', '_': '_', '~': '~' };
const OPEN_OF = { ')': '(', ']': '[', '}': '{' };
// 커서 바로 뒤가 이런 글자(또는 줄 끝)일 때만 닫는 괄호를 넣는다. 글자 앞에서 치면 그 글자를 감싸려는 것이라 하나만 넣는다
const CLOSE_BEFORE = /[\s)\]}>.,;:!?'"`*_~]/;

// 한글 조합 중에 누른 Tab (웹 이슈 #43): 한글을 치다 누른 Tab은 글자를 확정하고 들여쓰지만, 한자·특수문자 후보 창에서 누른 Tab은
// 입력기가 후보 목록을 넓게 펼치는 데 쓴다. 한글을 치다 누른 Tab은 그 자리에서 조합을 끝내 한글을 확정하므로, 조합이 끝나기 전에
// 다른 키가 오거나 확정된 글이 한글이 아니면(후보를 마우스로 고르면 키가 오지 않는다) 그 Tab은 입력기가 쓴 것이다
const HANGUL_TEXT = /^[\u3131-\u3163\uAC00-\uD7A3]+$/; // 한글을 쳐서 확정되는 글: 요즘 한글 낱자(ㄱ–ㅣ)와 글자(가–힣)
const MODIFIER_KEY = /^(Shift|Control|Alt|Meta)/; // 홀로 누르면 글자를 넣지 않는 키 (Shift+Tab의 Shift 등). key와 code 둘 다 본다

// 편집기의 바깥 동작(저장, 초안 저장, 닫기, 더보기, 입력할 때)은 화면이 넘겨준다.
// 메모를 지우는 것도 저장이다: 비운 채 저장하면 화면이 지울지 묻고 지운다
export function createMemoEditor({
  text = '',
  hasMemo = false, // 저장된 메모가 있는지 (비우면 지워진다고 알린다)
  getMemo = () => '', // 저장된 메모 (변경 사항에서 지금 글과 비교한다. 그사이 기록이 바뀌어도 따라가도록 함수로 받는다)
  commitNote = '',
  ariaLabel = '메모',
  title = '메모', // 머리에 보이는 제목과 그 옆의 작은 글
  subtitle = '',
  onInput = () => {},
  onSave = () => {}, // 저장 버튼과 Ctrl+Enter (커밋할지 묻는 것은 화면이 정한다)
  onSaveDraft = () => {}, // Ctrl+S: 메모는 그대로 두고 초안만 저장한다. 편집기는 열어 둔다
  onCancel = () => {}, // 닫기 버튼, Esc
  onMore = () => {}, // 더보기 버튼 (누른 버튼을 넘긴다. 펼칠 목록은 화면이 그린다)
} = {}) {
  const el = document.createElement('div');
  el.className = 'memo-editor';
  const uid = ++editorCount;
  // 도구 모음(보기 전환 + 서식)은 WAI-ARIA 도구 모음 패턴을 따른다: Tab으로는 한 번만 멈추고, 안에서는 화살표로 옮긴다.
  // 작성 칸에서는 Tab이 들여쓰기라 Alt+F10으로 도구 모음에 가고(웹 편집기 TinyMCE·CKEditor의 관례), Esc로 작성 칸에 돌아온다
  el.innerHTML = `
    <div class="memo-editor-head">
      <p class="memo-editor-title"></p>
      <span class="memo-editor-sub"></span>
      <button type="button" class="btn btn-sm btn-icon memo-close-btn" data-action="cancel" aria-label="닫기" title="닫기 (Esc)">
        ${CLOSE_ICON}
      </button>
    </div>
    <div class="memo-toolbar" role="toolbar" aria-label="메모 편집 도구" aria-keyshortcuts="Alt+F10">
      <div class="memo-modes" role="group" aria-label="편집 보기">
        <button type="button" class="memo-mode" data-mode="write" aria-pressed="true">작성</button>
        <button type="button" class="memo-mode" data-mode="preview" aria-pressed="false" title="미리보기 켜고 끄기 (${MOD}+Shift+P)">미리보기</button>
      </div>
      <div class="memo-format" role="group" aria-label="마크다운 서식">
        ${FORMATS.map((f) => f
          ? `<button type="button" class="memo-format-btn" data-format="${f.name}" title="${f.label}" aria-label="${f.label}">${f.icon}</button>`
          : '<span class="memo-format-sep" aria-hidden="true"></span>').join('')}
      </div>
    </div>
    <div class="memo-panes">
      <textarea class="memo-input" spellcheck="false"
        placeholder="이 질문을 내 언어로 정리해보세요.&#10;&#10;## 핵심&#10;- 한 문장으로 답하면?&#10;- 헷갈렸던 점, 나만의 예시"></textarea>
      <div class="memo-pane-preview">
        <div class="memo-preview memo-md" aria-label="미리보기"></div>
      </div>
      <div class="memo-pane-changes">
        <div class="memo-changes" aria-label="변경 사항"></div>
      </div>
    </div>
    <div class="memo-editor-foot">
      <div class="memo-editor-info">
        <span class="memo-count"></span>
        <span class="memo-draft-state"></span>
        <span class="memo-hint" aria-live="polite"></span>
      </div>
      <div class="memo-editor-buttons">
        <button type="button" class="btn btn-sm memo-changes-btn" data-action="changes" aria-pressed="false" title="저장한 메모와 비교해 바뀐 줄 보기" hidden>
          <span class="memo-diff-stat is-add" aria-hidden="true"></span><span class="memo-diff-stat is-del" aria-hidden="true"></span>
        </button>
        <button type="button" class="btn btn-sm btn-icon memo-more-btn" data-action="more" aria-label="더보기" aria-haspopup="menu" aria-expanded="false" title="더보기">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3.5" y="10.5" width="3" height="3" rx="0.6"></rect><rect x="10.5" y="10.5" width="3" height="3" rx="0.6"></rect><rect x="17.5" y="10.5" width="3" height="3" rx="0.6"></rect></svg>
        </button>
        <button type="button" class="btn btn-sm btn-primary" data-action="save" title="저장 (${MOD}+Enter)">저장</button>
      </div>
    </div>
    <p class="memo-commit-note"></p>
    <span class="sr-only" id="memo-keys-${uid}">Tab은 들여쓰기, Shift+Tab은 내어쓰기입니다. Alt+F10을 누르면 서식 도구 모음으로 가고, 도구 모음에서 Esc를 누르면 작성 칸으로 돌아옵니다.</span>`;

  const input = el.querySelector('.memo-input');
  const preview = el.querySelector('.memo-preview');
  const changes = el.querySelector('.memo-changes');
  const count = el.querySelector('.memo-count');
  const draftState = el.querySelector('.memo-draft-state');
  const saveButton = el.querySelector('[data-action="save"]');
  const hint = el.querySelector('.memo-hint');
  const commit = el.querySelector('.memo-commit-note');
  const toolbar = el.querySelector('.memo-toolbar');
  const changesButton = el.querySelector('[data-action="changes"]');

  // ----- 도구 모음: Tab으로 한 번만 멈추는 자리(tabIndex 0)는 마지막으로 머문 버튼 하나다 -----
  let toolbarCurrent = el.querySelector('.memo-format-btn'); // 처음 Alt+F10은 서식 버튼으로 간다

  // 지금 누를 수 있는 도구 버튼 (미리보기에서 숨긴 서식 버튼은 뺀다)
  function toolbarItems() {
    return [...toolbar.querySelectorAll('button')]
      .filter((button) => button.getClientRects().length > 0 && getComputedStyle(button).visibility !== 'hidden');
  }

  function updateToolbarStop() {
    const items = toolbarItems();
    if (items.length && !items.includes(toolbarCurrent)) {
      toolbarCurrent = items.find((button) => button.getAttribute('aria-pressed') === 'true') || items[0];
    }
    for (const button of toolbar.querySelectorAll('button')) button.tabIndex = button === toolbarCurrent ? 0 : -1;
  }

  // 브라우저는 Alt·Ctrl을 함께 누른 단축키를 키보드 이동으로 치지 않아, 마우스로 작성 칸을 눌렀다면
  // 그냥 focus()로 옮긴 버튼에는 포커스 테두리를 그리지 않는다. 키보드로 옮긴 것이니 테두리를 보이라고 알려준다
  function focusToolbar() {
    updateToolbarStop();
    toolbarCurrent?.focus({ focusVisible: true });
  }

  toolbar.addEventListener('focusin', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    toolbarCurrent = button;
    updateToolbarStop();
  });

  toolbar.addEventListener('keydown', (e) => {
    // 도구 모음에서 Esc는 작성 칸으로 돌아간다 (작성 칸이 없는 미리보기에서는 전처럼 편집 취소, 변경 사항에서는 보던 보기로)
    if (e.key === 'Escape' && mode === 'write') {
      e.preventDefault();
      e.stopPropagation();
      input.focus();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const items = toolbarItems();
    const index = items.indexOf(document.activeElement);
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: items.length - 1 }[e.key];
    if (index === -1 || next === undefined) return;
    e.preventDefault();
    items[(next + items.length) % items.length].focus();
  });

  updateToolbarStop(); // 붙이기 전이라 보이는 버튼을 잴 수 없으니 일단 첫 서식 버튼에 자리를 둔다 (mount 때 다시 정한다)

  input.maxLength = MEMO_MAX;
  input.value = text;
  input.setAttribute('aria-label', ariaLabel);
  input.setAttribute('aria-describedby', `memo-keys-${uid}`); // 화면 읽기 도구에 작성 칸의 키를 알린다 (화면에는 보이지 않는다)
  commit.textContent = commitNote;
  commit.hidden = !commitNote;
  el.querySelector('.memo-editor-title').textContent = title;
  el.querySelector('.memo-editor-sub').textContent = subtitle;

  // 보기: 'write' | 'preview' | 'changes'. 편집기는 늘 작성으로 연다. 고치려고 연 것이니, 지난번에 미리보기로 닫았더라도 바로 쓸 수 있어야 한다
  //   (예전에는 고른 보기를 이 브라우저에 기억해, 미리보기로 닫으면 다음에도 미리보기로 열려 작성으로 한 번 더 바꿔야 했다)
  let mode = 'write';
  let previewTimer = 0;
  let previewRun = 0;
  let busy = false;
  let shiftEnter = false;
  let composing = false; // 작성 칸에서 조합이 진행 중인지 (compositionstart부터 compositionend까지)
  let pendingTab = null; // 한글 조합 중에 누른 Tab (true면 Shift+Tab). 조합이 끝나 한글이 확정되면 들여쓴다 (HANGUL_TEXT)
  let pendingDraftSave = false; // 한글 조합 중에 누른 Ctrl+S
  let pendingPreviewToggle = false; // 한글 조합 중에 누른 Ctrl+Shift+P
  let savedMemo = hasMemo; // 저장된 메모가 있는지 (비우고 저장하면 지워진다고 알린다)
  let modeBeforeChanges = 'write'; // 변경 사항을 열기 전에 보던 보기 (변경 사항을 끄면 돌아간다)
  let changesTimer = 0;

  // ----- 보기 전환 -----

  // focusVisible: 단축키로 바꿨을 때 옮겨 간 보기 버튼에 포커스 테두리를 보인다 (focusToolbar와 같은 이유)
  function applyMode({ focus = false, focusVisible = false } = {}) {
    el.dataset.mode = mode;
    for (const button of el.querySelectorAll('.memo-mode')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    changesButton.setAttribute('aria-pressed', String(mode === 'changes'));
    renderPreview();
    renderChanges();
    updateChangesButton();
    updateToolbarStop(); // 보기에 따라 숨는 버튼이 달라진다
    if (!focus) return;
    // 미리보기·변경 사항에서는 작성 칸이 숨으므로 그 보기를 연 버튼에 포커스를 둔다 (Esc, Ctrl+Enter, Ctrl+Shift+P가 계속 편집기에 닿게)
    if (mode !== 'write') modeButton().focus({ focusVisible });
    else input.focus();
  }

  // 작성 칸이 없는 보기에서 포커스를 둘 자리: 미리보기는 눌린 보기 버튼, 변경 사항은 꼬리의 '+3 −1' 버튼
  const modeButton = () => (mode === 'changes' ? changesButton : el.querySelector('.memo-mode[aria-pressed="true"]'));

  function setMode(next, { focusVisible = false } = {}) {
    if (next === 'changes' && mode !== 'changes') modeBeforeChanges = mode;
    mode = next;
    applyMode({ focus: true, focusVisible });
  }

  // 꼬리의 '+3 −1' 버튼: 변경 사항을 켜고 끈다. 끄면 그 전에 보던 보기(작성 · 미리보기)로 돌아간다
  function toggleChanges() {
    setMode(mode === 'changes' ? modeBeforeChanges : 'changes');
  }

  // 변경 사항은 '+3 −1'로 잠깐 펼쳐 보는 보기라, 닫는 키(Esc, 앱의 ←·뒤로 가기)는 편집기보다 이 보기를 먼저 닫는다 (앱 이슈 #15).
  // 변경 사항을 보던 중이면 그 전에 보던 보기로 돌아가고 true, 아니면 false (그때는 부른 쪽이 편집기를 닫는다)
  function leaveChanges({ focus = true } = {}) {
    if (mode !== 'changes') return false;
    mode = modeBeforeChanges;
    applyMode({ focus });
    return true;
  }

  // Ctrl+Shift+P (맥은 Cmd+Shift+P): 미리보기를 켜고 끈다. GitHub 편집기의 작성·미리보기 전환과 같은 키다.
  // Firefox는 이 키를 사생활 보호 창 열기로 예약해 페이지에 전달하지 않으므로, Firefox에서는 사생활 보호 창이 열린다
  function togglePreview() {
    setMode(mode === 'preview' ? 'write' : 'preview', { focusVisible: true });
  }

  // ----- 미리보기 -----

  async function renderPreview() {
    if (mode !== 'preview') return;
    const value = input.value;
    if (!value.trim()) {
      const note = document.createElement('p');
      note.className = 'memo-preview-note';
      note.textContent = '미리 볼 내용이 없어요. 작성 칸에 마크다운으로 써보세요.';
      preview.replaceChildren(note);
      return;
    }
    const run = ++previewRun;
    try {
      await loadMarkdown();
    } catch (err) {
      console.error(err);
      if (run !== previewRun) return;
      const note = document.createElement('p');
      note.className = 'memo-preview-note';
      note.textContent = '미리보기를 불러오지 못했어요. 연결을 확인하고 다시 시도해주세요.';
      preview.replaceChildren(note);
      return;
    }
    if (run !== previewRun || mode !== 'preview') return; // 그사이 더 나중에 그리기 시작했으면 그대로 둔다
    renderMarkdown(preview, value);
  }

  function schedulePreview() {
    if (mode !== 'preview') return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, PREVIEW_DELAY);
  }

  // ----- 변경 사항: 저장된 메모와 지금 글을 줄 단위로 비교한다 (메모로 저장하면 바뀌는 줄) -----
  // 꼬리의 '+3 −1' 버튼이 바뀐 줄 수를 늘 보여 주고, 누르면 본문에 바뀐 줄을 그린다. 도구 모음의 보기 전환에 두지 않는 까닭:
  // 보기 버튼이 셋이면 옆 패널(가장 좁을 때 460px)에서 도구 모음이 한 줄에 들지 않아 두 줄이 되고, 그만큼 작성 칸이 줄어든다.
  // 변경 사항 보기에서는 작성 칸이 숨어 글이 바뀌지 않으므로, 보기를 바꿀 때와 화면이 글을 바꿀 때(setText)만 다시 그린다

  function renderChanges() {
    if (mode !== 'changes') return;
    renderMemoDiff(changes, normalizeMemo(getMemo()), normalizeMemo(input.value));
  }

  // 바뀐 줄이 있을 때만 버튼을 보인다 (변경 사항을 보는 중에는 돌아갈 수 있게 늘 보인다)
  function updateChangesButton() {
    clearTimeout(changesTimer);
    const { added, removed } = diffMemo(normalizeMemo(getMemo()), normalizeMemo(input.value));
    const [add, del] = changesButton.children;
    add.textContent = `+${added}`;
    del.textContent = `−${removed}`;
    changesButton.setAttribute('aria-label', `변경 사항 보기, ${added}줄 더하고 ${removed}줄 지움`);
    changesButton.hidden = !added && !removed && mode !== 'changes';
    // 포커스가 있던 버튼이 숨으면 포커스가 페이지 처음으로 튕기므로, 지금 보기에서 쓰는 자리로 옮긴다
    if (changesButton.hidden && document.activeElement === changesButton) (mode === 'write' ? input : modeButton()).focus();
  }

  function scheduleChangesButton() {
    clearTimeout(changesTimer);
    changesTimer = setTimeout(updateChangesButton, CHANGES_DELAY);
  }

  // 저장된 메모를 다 비우면 지워진다고 알린다 (그 밖에는 비워 두어 꼬리에 보이지 않는다)
  function updateHint() {
    hint.textContent = savedMemo && !input.value.trim() ? HINT_CLEARING : '';
  }

  function updateCount() {
    const length = input.value.length;
    count.textContent = `${length.toLocaleString()} / ${MEMO_MAX.toLocaleString()}`;
    count.dataset.level = length >= MEMO_MAX ? 'full' : length >= MEMO_MAX * 0.9 ? 'near' : '';
  }

  // ----- 글 고치기: 되돌리기(Ctrl+Z)가 되도록 브라우저 입력 명령으로 바꾼다 -----

  // 글자 수 제한(maxLength)은 직접 입력할 때만 브라우저가 막는다. 편집기가 넣는 글(Tab, 서식, 목록 이어 쓰기)도
  // 제한을 넘기면 넣지 않고 글자 수 표시를 살짝 흔들어 알린다. 고친 글을 넣었으면 true
  function replaceRange(start, end, replacement, selStart, selEnd = selStart) {
    input.focus();
    if (start === end && !replacement) {
      input.setSelectionRange(selStart, selEnd);
      return true;
    }
    const nextLength = input.value.length - (end - start) + replacement.length;
    if (nextLength > MEMO_MAX && nextLength > input.value.length) { // 이미 넘친 글을 줄이는 고침은 막지 않는다
      count.classList.remove('is-bump');
      void count.offsetWidth; // 연달아 눌러도 다시 흔들리게 한다
      count.classList.add('is-bump');
      return false;
    }
    input.setSelectionRange(start, end);
    ownEdits++; // 이 고침의 input은 건너뛰고, 자동으로 넣은 닫는 괄호는 아래에서 바로 옮긴다 (movePairs)
    const done = replacement
      ? document.execCommand('insertText', false, replacement)
      : document.execCommand('delete');
    if (!done || input.value.slice(start, start + replacement.length) !== replacement) {
      input.setRangeText(replacement, start, end, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    shiftPairs(start, end, replacement.length);
    input.setSelectionRange(selStart, selEnd);
    return true;
  }

  // 선택한 글자를 기호로 감싼다. 이미 감싸져 있으면 벗긴다
  function wrap(before, after, placeholder) {
    const { selectionStart: s, selectionEnd: e, value } = input;
    const selected = value.slice(s, e);
    if (value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
      replaceRange(s - before.length, e + after.length, selected, s - before.length, e - before.length);
      return;
    }
    const inner = selected || placeholder;
    replaceRange(s, e, before + inner + after, s + before.length, s + before.length + inner.length);
  }

  function link() {
    const { selectionStart: s, selectionEnd: e, value } = input;
    const selected = value.slice(s, e);
    if (/^https?:\/\/\S+$/.test(selected)) {
      const label = '링크 이름';
      replaceRange(s, e, `[${label}](${selected})`, s + 1, s + 1 + label.length);
    } else {
      const label = selected || '링크 이름';
      const url = 'https://';
      const start = s + label.length + 3;
      replaceRange(s, e, `[${label}](${url})`, selected ? start : s + 1, selected ? start + url.length : s + 1 + label.length);
    }
  }

  // 선택한 줄들 앞에 기호를 붙인다. 모든 줄에 이미 있으면 뗀다 (목록끼리는 서로 바꾼다)
  function prefixLines(kind) {
    const { selectionStart: s, selectionEnd: e, value } = input;
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    // 다음 줄 맨 앞까지 선택했으면 그 줄은 빼고 센다
    const endAt = e > s && value[e - 1] === '\n' ? e - 1 : e;
    const lineEndIndex = value.indexOf('\n', endAt);
    const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
    const lines = value.slice(lineStart, lineEnd).split('\n');
    const rule = LINE_PREFIX[kind];
    const filled = lines.filter((line) => line.trim());
    const remove = filled.length > 0 && filled.every((line) => rule.match.test(line.trimStart()));

    let n = 0;
    const next = lines.map((line) => {
      if (!line.trim() && lines.length > 1) return line;
      const [, indent, rest] = line.match(/^(\s*)(.*)$/);
      if (remove) return indent + rest.replace(rule.match, '');
      n++;
      const bare = rule.strip ? rest.replace(rule.strip, '') : rest;
      const prefix = { heading: '## ', ul: '- ', ol: `${n}. `, task: '- [ ] ', quote: '> ' }[kind];
      return indent + prefix + bare;
    }).join('\n');

    if (lines.length === 1) {
      // 한 줄이면 커서를 글자와 함께 옮기되, 새로 붙인 기호 앞에 남지 않게 한다
      const shifted = s + next.length - (lineEnd - lineStart);
      const prefixEnd = lineStart + (next.match(/^\s*(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)?/)[0].length);
      replaceRange(lineStart, lineEnd, next, remove ? Math.max(shifted, lineStart) : Math.max(shifted, prefixEnd));
    } else {
      replaceRange(lineStart, lineEnd, next, lineStart, lineStart + next.length);
    }
  }

  function codeBlock() {
    const { selectionStart: s, selectionEnd: e, value } = input;
    const selected = value.slice(s, e);
    const lead = s > 0 && value[s - 1] !== '\n' ? '\n' : '';
    const tail = e < value.length && value[e] !== '\n' ? '\n' : '';
    const block = `${lead}\`\`\`\n${selected}\n\`\`\`${tail}`;
    const innerStart = s + lead.length + 4;
    replaceRange(s, e, block, innerStart, innerStart + selected.length);
  }

  // ----- Tab 들여쓰기 · Shift+Tab 내어쓰기 -----
  // 마크다운의 하위 목록은 위 항목의 글이 시작하는 자리까지 들여써야 한다 ("- a" 밑은 2칸, "1. a" 밑은 3칸, " - a" 밑은 3칸).
  // 칸 수를 고정하면 번호 목록에서 하위 목록이 되지 않으므로, 목록 줄은 위 항목에 맞춰 들여쓴다. 그 밖의 줄은 2칸씩

  const INDENT_UNIT = 2;
  const LIST_LINE = /^([ \t]*)([-*+]|\d{1,9}[.)])( +|$)/;

  // 줄의 들여쓰기 폭(탭은 4칸으로 센다)과, 목록 줄이면 그 항목의 글이 시작하는 자리
  function lineInfo(line) {
    const lead = line.match(/^[ \t]*/)[0];
    const indent = lead.replace(/\t/g, '    ').length;
    const list = line.match(LIST_LINE);
    const content = list ? indent + list[2].length + Math.min(Math.max(list[3].length, 1), 4) : null;
    return { lead: lead.length, indent, content };
  }

  // 목록 줄 하나를 들여쓰거나(바로 위 같은 수준 항목의 하위로) 내어쓸(한 수준 위로) 들여쓰기 폭
  function listTarget(lines, index, outdent) {
    const current = lineInfo(lines[index]);
    for (let i = index - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.trim()) continue;
      if (/^\s*(#{1,6}\s|```|~~~)/.test(line)) break; // 제목이나 코드 블록을 넘어서는 찾지 않는다
      const info = lineInfo(line);
      if (info.content === null) continue; // 목록 항목에 이어 쓴 줄은 건너뛴다
      if (outdent) {
        if (info.indent < current.indent) return info.indent;
      } else if (info.indent === current.indent) {
        return info.content;
      } else if (info.indent < current.indent) {
        break;
      }
    }
    // 위에 기준이 될 항목이 없으면 2칸씩 옮긴다
    return outdent ? Math.max(0, current.indent - INDENT_UNIT) : current.indent + INDENT_UNIT;
  }

  // Tab과 Shift+Tab은 언제나 줄 단위로 움직여, Shift+Tab이 방금 누른 Tab을 그대로 되돌린다.
  // 커서가 줄 어디에 있든 줄 맨 앞의 들여쓰기만 바꾸고, 목록 항목이면 그 아래 하위 항목도 함께 옮긴다
  function indentLines(outdent) {
    if (mode !== 'write') return;
    const { selectionStart: s, selectionEnd: e, value } = input;
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    const endAt = e > s && value[e - 1] === '\n' ? e - 1 : e;
    const lineEndIndex = value.indexOf('\n', endAt);
    const selectedEnd = lineEndIndex === -1 ? value.length : lineEndIndex;

    // 글 전체에서 줄을 나눠, 위쪽 목록 항목도 보고 들여쓰기 폭을 정한다
    const allLines = value.split('\n');
    const firstLine = value.slice(0, lineStart).split('\n').length - 1;
    const selected = value.slice(lineStart, selectedEnd).split('\n');
    let lead = selected.findIndex((line) => line.trim());
    // 빈 줄 하나(공백만 있는 줄 포함)에서 누르면 그 줄의 들여쓰기를 바꾼다 (코드 블록에서 새 줄을 들여쓰고 쓸 때)
    if (lead === -1 && selected.length === 1) lead = 0;
    if (lead === -1) return;
    const leadInfo = lineInfo(selected[lead]);
    const isList = leadInfo.content !== null;
    const target = isList
      ? listTarget(allLines, firstLine + lead, outdent)
      : outdent ? Math.max(0, leadInfo.indent - INDENT_UNIT) : leadInfo.indent + INDENT_UNIT;
    // 여러 줄은 첫 줄과 같은 폭만큼 함께 옮겨, 줄 사이의 들여쓰기 관계를 지킨다
    const delta = target - leadInfo.indent;
    if (!delta) return;

    // 목록 항목이면 바로 아래에 더 깊이 들여쓴 줄(하위 항목, 항목 안의 코드 등)까지 함께 옮긴다. 사이의 빈 줄도 포함한다
    let lastLine = firstLine + selected.length - 1;
    if (isList) {
      for (let i = lastLine + 1; i < allLines.length; i++) {
        if (!allLines[i].trim()) continue;
        if (lineInfo(allLines[i]).indent <= leadInfo.indent) break;
        lastLine = i;
      }
    }
    const lines = allLines.slice(firstLine, lastLine + 1);
    const lineEnd = lineStart + lines.join('\n').length;
    const only = lines.length === 1;
    // 이어 쓰기로 붙여 준 빈 항목을 들여쓰거나 내어써도, Enter로 목록을 끝낼 수 있는 항목으로 계속 기억한다
    const movingAutoItem = autoItem && autoItem.start === lineStart && lines[0] === autoItem.text;

    const changes = lines.map((line) => {
      if (!line.trim() && !only) return { line, oldLead: 0, newLead: 0 };
      const info = lineInfo(line);
      const newLead = Math.max(0, info.indent + delta);
      return { line: ' '.repeat(newLead) + line.slice(info.lead), oldLead: info.lead, newLead };
    });
    const next = changes.map((change) => change.line).join('\n');

    // 커서와 선택이 글자와 함께 움직이게 옮긴다. 줄 맨 앞에서 시작한 여러 줄 선택은 줄 맨 앞에 둔다
    const mapPosition = (position, keepLineStart) => {
      let offset = lineStart;
      for (let i = 0; i < lines.length; i++) {
        const lineLength = lines[i].length;
        if (position <= offset + lineLength || i === lines.length - 1) {
          const column = position - offset;
          const { oldLead, newLead } = changes[i];
          const before = changes.slice(0, i).reduce((sum, change) => sum + change.line.length + 1, 0);
          if (keepLineStart && column === 0) return lineStart + before;
          const newColumn = column >= oldLead ? column - oldLead + newLead : Math.min(column, newLead);
          return lineStart + before + newColumn;
        }
        offset += lineLength + 1;
      }
      return position;
    };
    const keep = s !== e;
    const done = replaceRange(lineStart, lineEnd, next, mapPosition(s, keep), s === e ? mapPosition(s, false) : mapPosition(e, false));
    if (done && movingAutoItem) autoItem = { start: lineStart, text: changes[0].line };
  }

  function applyFormat(name) {
    if (mode !== 'write') return;
    if (name === 'bold') wrap('**', '**', '굵은 글씨');
    else if (name === 'code') wrap('`', '`', '코드');
    else if (name === 'link') link();
    else if (name === 'codeblock') codeBlock();
    else prefixLines(name);
  }

  // 목록 안에서 Enter를 누르면 다음 항목 기호를 붙여 준다.
  // 그렇게 붙여 준 빈 항목에서 한 번 더 누르면, 하위 항목이면 한 수준 밖으로 꺼내고 맨 바깥이면 목록을 끝낸다 (기호를 지운다).
  // 직접 입력한 기호("- ")는 지우지 않고 그냥 줄을 바꾼다.
  // 한글 입력 중에 누른 Enter도 글자가 확정된 뒤에 오는 beforeinput에서 처리한다
  let autoItem = null; // 이어 쓰기로 붙여 준 빈 항목 { start: 줄 시작 위치, text: 들여쓰기 + 기호 }

  function continueList(e) {
    if (e.inputType !== 'insertLineBreak' || shiftEnter) return;
    const { selectionStart: s, selectionEnd: end, value } = input;
    if (s !== end) return;
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    const before = value.slice(lineStart, s);
    const match = before.match(LIST_ITEM);
    if (!match) return;
    const lineEndIndex = value.indexOf('\n', s);
    const after = value.slice(s, lineEndIndex === -1 ? value.length : lineEndIndex);

    if (!before.slice(match[0].length).trim() && !after.trim()) {
      const auto = autoItem && autoItem.start === lineStart && before === autoItem.text;
      if (!auto) {
        autoItem = null;
        return; // 직접 입력한 빈 항목: 브라우저가 줄만 바꾼다
      }
      e.preventDefault();
      if (match[1]) {
        indentLines(true); // 하위의 빈 항목: 한 수준 밖으로 (빈 항목으로 계속 기억된다)
        return;
      }
      autoItem = null;
      replaceRange(lineStart, s, '', lineStart);
      return;
    }
    e.preventDefault();
    let marker = match[2];
    if (match[3]) marker = `${Number(match[3]) + 1}${match[4]} `;
    else if (/\[[ xX]\]/.test(marker)) marker = marker.replace(/\[[ xX]\]/, '[ ]');
    const insert = `\n${match[1]}${marker}`;
    if (replaceRange(s, s, insert, s + insert.length)) autoItem = { start: s + 1, text: match[1] + marker };
  }

  // ----- 괄호 자동 완성 · 선택 감싸기 -----
  // 휴대폰 자판(한글 입력 포함)은 keydown에 어떤 글자인지 알려주지 않으므로(key가 'Unidentified', keyCode 229),
  // 글자가 들어오기 직전의 beforeinput에서 본다. 고친 글은 replaceRange로 넣어 Ctrl+Z 한 번에 되돌린다.
  // 자동으로 넣은 닫는 괄호는 기억해 두었다가 (VS Code와 같이)
  //   - 그 앞에서 같은 괄호를 치면 하나 더 넣지 않고 넘어가고,
  //   - 빈 짝 '(|)'에서 지우면 짝째 지운다.
  // 직접 친 닫는 괄호는 기억하지 않아, 그 앞에서 괄호를 쳐도 늘 새로 들어간다
  let pairs = []; // 자동으로 넣은 닫는 괄호 { at: 위치, char } (앞에서 글을 고치면 따라 옮긴다)
  let edit = null; // 브라우저가 넣는 입력이 고치는 자리 { start, end, length: 고치기 전 글 길이, type } (beforeinput에서 적는다)
  // replaceRange가 넣고 아직 input이 오지 않은 고침 수. 그 고침은 replaceRange가 괄호 자리를 바로 옮기므로 input에서는 건너뛴다.
  // beforeinput 안에서 넣은 글(execCommand)의 input은 그 입력이 끝난 뒤로 미뤄져 오므로, input에서 옮기면 자리가 어긋난다
  let ownEdits = 0;

  function autoPair(e) {
    if (e.isComposing || mode !== 'write') return;
    const { selectionStart: s, selectionEnd: end, value } = input;
    if (e.inputType === 'deleteContentBackward') {
      const pair = s === end && pairs.find((p) => p.at === s);
      if (!pair || value[s - 1] !== OPEN_OF[pair.char] || value[s] !== pair.char) return;
      e.preventDefault();
      replaceRange(s - 1, s + 1, '', s - 1);
      return;
    }
    if (e.inputType !== 'insertText' || !e.data || [...e.data].length !== 1) return;
    const ch = e.data;
    // 고른 글을 감싼다. 감싼 뒤에도 안의 글을 골라 두어, 한 번 더 치면 겹쳐 감싼다 (*를 두 번 치면 **굵게**)
    if (s !== end) {
      const close = SURROUND[ch];
      if (!close || value.length + 2 > MEMO_MAX) return; // 넘치면 브라우저에 맡긴다 (고른 글을 그 글자로 바꾼다)
      e.preventDefault();
      replaceRange(s, end, ch + value.slice(s, end) + close, s + 1, end + 1);
      return;
    }
    // 자동으로 넣은 닫는 괄호 앞에서 같은 괄호를 치면 넘어간다
    const pair = pairs.find((p) => p.at === s && p.char === ch);
    if (pair && value[s] === ch) {
      e.preventDefault();
      pairs = pairs.filter((p) => p !== pair);
      input.setSelectionRange(s + 1, s + 1);
      return;
    }
    const close = AUTO_CLOSE[ch];
    if (!close) return;
    if ((value[s] && !CLOSE_BEFORE.test(value[s])) || value[s - 1] === '\\') return; // 글자 앞, \( 처럼 기호를 그대로 쓸 때
    if (value.length + 2 > MEMO_MAX) return;
    e.preventDefault();
    if (replaceRange(s, s, ch + close, s + 1)) pairs.push({ at: s + 1, char: close });
  }

  // [start, end)를 inserted자로 바꿨을 때 기억해 둔 닫는 괄호를 옮긴다: 고친 자리 앞이면 그대로, 뒤면 늘거나 준 만큼, 고친 자리 안이면 잊는다
  function shiftPairs(start, end, inserted) {
    if (!pairs.length) return;
    const delta = inserted - (end - start);
    pairs = pairs
      .map((p) => (p.at < start ? p : p.at >= end ? { ...p, at: p.at + delta } : null))
      .filter((p) => p && input.value[p.at] === p.char);
  }

  // input: 브라우저가 넣은 글이면 beforeinput에서 적어 둔 자리로 닫는 괄호를 옮긴다. 어디를 고쳤는지 모르면 다 잊는다
  function movePairs() {
    const change = edit;
    edit = null;
    if (ownEdits) {
      ownEdits--;
      return;
    }
    if (!pairs.length) return;
    if (!change) {
      pairs = [];
      return;
    }
    const delta = input.value.length - change.length;
    let { start, end } = change;
    // 커서만 둔 채 지웠으면(Backspace, Delete, 한글 조합 중 지우기) 지운 칸은 커서 앞(Delete면 뒤)이다
    if (start === end && delta < 0) {
      if (/Forward/.test(change.type || '')) end = start - delta;
      else start = end + delta;
    }
    shiftPairs(start, end, end - start + delta);
  }

  // 브라우저가 글을 넣기 직전: 고칠 자리를 적어 두고(movePairs), 목록 이어 쓰기와 괄호를 처리한다
  function beforeInput(e) {
    edit = { start: input.selectionStart, end: input.selectionEnd, length: input.value.length, type: e.inputType };
    continueList(e);
    if (!e.defaultPrevented) autoPair(e);
  }

  // ----- 이벤트 -----

  el.addEventListener('click', (e) => {
    const target = e.target.closest('button');
    if (!target || busy) return;
    if (target.dataset.mode) setMode(target.dataset.mode);
    else if (target.dataset.action === 'changes') toggleChanges();
    else if (target.dataset.format) applyFormat(target.dataset.format);
    else if (target.dataset.action === 'save') onSave();
    else if (target.dataset.action === 'more') onMore(target);
    else if (target.dataset.action === 'cancel') onCancel();
  });

  // 서식 버튼을 눌러도 작성 칸의 선택이 풀리지 않게 한다
  el.querySelector('.memo-format').addEventListener('mousedown', (e) => e.preventDefault());

  // 조합 중에 누른 Tab을 들여쓰지 않고 버린다 (HANGUL_TEXT 위의 설명). 조합이 끝나기 전에 어딘가를 누르면 조합이 그 클릭으로 끝나므로,
  // Tab을 미뤄 둔 동안만 페이지 어디를 누르든 알 수 있게 document에서 듣는다
  function dropPendingTab() {
    pendingTab = null;
    document.removeEventListener('pointerdown', dropPendingTab, true);
  }

  input.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    // 조합 중에 누른 Tab 뒤에 다른 키가 오면(후보를 고르는 숫자·Enter·화살표, 후보 창을 닫는 Esc, 이어 치는 글자) 그 Tab은 입력기가 쓴 것이다
    const isTab = e.key === 'Tab' || e.code === 'Tab';
    if (pendingTab !== null && !isTab && !MODIFIER_KEY.test(e.key) && !MODIFIER_KEY.test(e.code)) dropPendingTab();
    if (e.key === 'Enter') shiftEnter = e.shiftKey;
    // Alt+F10: 서식 도구 모음으로 (작성 칸의 선택은 그대로 남아, 도구를 누르면 그 선택에 적용하고 작성 칸으로 돌아온다)
    if (isToolbarKey(e)) {
      e.preventDefault();
      focusToolbar();
      return;
    }
    // Tab은 다음 버튼으로 넘어가지 않고 들여쓴다 (작성 칸을 떠날 때는 Ctrl+Enter 저장, Esc 취소).
    // 한글 조합 중에 누른 Tab은 조합이 끝나 한글이 확정된 뒤에 들여쓴다 (조합 중에는 key가 'Process'라 code로 본다).
    // 한자·특수문자 후보 창에서 누른 Tab은 들여쓰지 않는다 (HANGUL_TEXT 위의 설명).
    // keyCode 229(입력기가 받은 키)는 조합이 아직 진행 중일 때만 조합 중으로 본다: Safari는 조합을 끝낸 뒤에 그 Tab을 229로 보내는데,
    // 그때 미루면 끝날 조합이 없어 들여쓰지 못한다
    if (isTab && !mod && !e.altKey) {
      e.preventDefault();
      if (busy) return;
      if (e.isComposing || (composing && e.keyCode === 229)) {
        pendingTab = e.shiftKey;
        document.addEventListener('pointerdown', dropPendingTab, true);
      } else {
        indentLines(e.shiftKey);
      }
      return;
    }
    // Ctrl+S: 브라우저의 '페이지 저장' 대신 초안 저장. 한글 조합 중이면 글자가 확정된 뒤에 저장한다
    if (isShortcut(e, 's')) {
      e.preventDefault();
      if (busy) return;
      if (e.isComposing || e.keyCode === 229) pendingDraftSave = true;
      else onSaveDraft();
      return;
    }
    // Ctrl+Shift+P: 미리보기로. 한글 조합 중이면 글자가 확정된 뒤에 바꾼다 (작성 칸을 숨기기 전에 마지막 글자를 넣는다)
    if (isPreviewToggle(e)) {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) pendingPreviewToggle = true;
      else togglePreview();
      return;
    }
    if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중인 키는 입력기에 맡긴다
    if (e.key === 'Enter' && mod) {
      e.preventDefault();
      if (!busy) onSave();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!busy && !leaveChanges()) onCancel();
    } else if (isShortcut(e, 'b')) {
      e.preventDefault();
      applyFormat('bold');
    } else if (isShortcut(e, 'k')) {
      e.preventDefault();
      applyFormat('link');
    }
  });

  // 미리보기 중이나 버튼에 포커스가 있을 때도 Esc로 닫기(변경 사항을 보던 중이면 그 보기만 닫기), Ctrl+Enter로 저장, Ctrl+S로 초안 저장,
  // Ctrl+Shift+P로 미리보기 전환을 한다
  el.addEventListener('keydown', (e) => {
    if (e.target === input) return;
    if (isToolbarKey(e)) {
      e.preventDefault();
      focusToolbar();
      return;
    }
    if (isPreviewToggle(e)) {
      e.preventDefault();
      togglePreview();
      return;
    }
    if (isShortcut(e, 's')) e.preventDefault(); // 저장 중에도 브라우저의 '페이지 저장' 창은 띄우지 않는다
    if (busy) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!leaveChanges()) onCancel();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onSave();
    } else if (isShortcut(e, 's')) {
      onSaveDraft();
    }
  });

  input.addEventListener('beforeinput', beforeInput);

  input.addEventListener('compositionstart', () => {
    composing = true;
  });

  input.addEventListener('compositionend', (e) => {
    composing = false;
    if (pendingDraftSave) {
      pendingDraftSave = false;
      setTimeout(onSaveDraft);
    }
    if (pendingPreviewToggle) {
      pendingPreviewToggle = false;
      setTimeout(togglePreview);
    }
    if (pendingTab === null) return;
    const outdent = pendingTab;
    dropPendingTab();
    // 한자·특수문자로 확정됐으면 후보 창에서 고른 것이다 (HANGUL_TEXT 위의 설명)
    if (!HANGUL_TEXT.test(e.data || '')) return;
    setTimeout(() => indentLines(outdent));
  });

  // 조합 중에 작성 칸을 떠나면(다른 창으로 가는 등) 미뤄 둔 Tab도 버린다
  input.addEventListener('blur', dropPendingTab);

  input.addEventListener('input', () => {
    movePairs();
    updateCount();
    updateHint();
    schedulePreview();
    scheduleChangesButton();
    onInput(input.value);
  });

  updateCount();
  updateHint();

  return {
    el,
    // 붙인 뒤에 부른다: 보이는 도구 버튼을 재서 Tab으로 멈출 자리를 정한다
    mount() {
      applyMode();
    },
    // keepSelection: 확인 창에서 '계속 쓰기'로 돌아올 때처럼, 커서를 끝으로 옮기지 않고 쓰던 자리로 돌아간다
    focus({ keepSelection = false } = {}) {
      if (mode !== 'write') {
        modeButton().focus();
        return;
      }
      input.focus({ preventScroll: true });
      if (keepSelection) return;
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollTop = input.scrollHeight;
    },
    getText: () => input.value,
    setText(value) {
      input.value = value;
      pairs = []; // 글을 통째로 바꿨으니 기억해 둔 닫는 괄호의 자리도 맞지 않는다
      updateCount();
      updateHint();
      renderPreview();
      renderChanges();
      updateChangesButton();
    },
    // 앱의 ←·뒤로 가기: 변경 사항을 보던 중이면 그 전 보기로 돌아가고 true (focus: 돌아간 보기에 초점을 줄지. 앱은 자판을 띄우지 않으려 주지 않는다)
    leaveChanges,
    // 저장된 메모가 바뀌었을 때 (다른 곳에서 저장한 메모를 새로 읽었을 때) 변경 사항을 다시 비교한다
    refreshChanges() {
      renderChanges();
      updateChangesButton();
    },
    setDraftState(textValue) {
      draftState.textContent = textValue;
    },
    // 저장된 메모가 생기거나 없어지면 알린다 (비우면 지워진다는 안내를 바꾼다)
    setHasMemo(value) {
      savedMemo = value;
      updateHint();
    },
    setBusy(value) {
      busy = value;
      saveButton.disabled = value;
      saveButton.textContent = value ? '저장 중…' : '저장';
      input.readOnly = value;
    },
    destroy() {
      clearTimeout(previewTimer);
      clearTimeout(changesTimer);
      dropPendingTab(); // 조합 중에 닫으면 document에 남은 리스너를 거둔다
    },
  };
}

// ---------- 겹친 곳 고르기 ----------
// 같은 글을 다른 곳에서도 고쳐 서로 겹친 곳(memo-merge.js의 충돌)마다, 남길 글을 고르게 한다.
// GitHub의 충돌 해결 화면처럼 메모 원문 전체를 줄 번호와 함께 한 상자에 보이고, 겹친 곳에 충돌 표시를 둔다:
//   <<<<<<< 현재 · 이 기기에서 쓴 글     [현재 수락]
//   (이 기기의 줄)
//   =======                              [모두 수락]
//   (다른 곳의 줄)
//   >>>>>>> 수신 · 다른 곳에서 저장한 초안 [수신 수락]
// 버튼 문구는 VS Code 한국어판을 따른다 (현재 · 수신 · 모두). 버튼이 놓인 줄이 곧 고르는 쪽이다.
// 겹친 곳 안에서 두 글이 다른 낱말은 진하게 칠하고, 한쪽만 고쳐 저절로 들어간 줄은 줄 번호 옆에 색 선을 긋는다.
// 다 고르면 합친 글을 편집기에 넣는다. 저장은 하지 않는다 (편집기에서 다듬은 뒤 다시 저장한다).
// parts: mergeMemo의 parts, theirsLabel: 다른 쪽 글의 이름 (예: 다른 곳에서 저장한 초안)
let conflictCount = 0;

const CONFLICT_MINE = '이 기기에서 쓴 글';
const LINE_ORIGIN = { mine: '이 기기에서 고친 줄', theirs: '다른 곳에서 고친 줄', both: '두 곳에서 똑같이 고친 줄' };

// 낱말(글자·숫자가 이어진 덩어리, 한국어는 어절), 띄어쓰기, 줄바꿈, 기호 하나를 한 토막으로 나눈다
const WORD_TOKEN = /[\p{L}\p{N}_]+|\n|[^\S\n]+|[^\p{L}\p{N}_\s]/gu;
const isSpaceToken = (token) => /^\s+$/.test(token);
const WORD_DIFF_MAX = 2_000_000; // 비교 표 칸 수가 이보다 크면(아주 긴 두 글) 낱말을 칠하지 않는다
const WORD_DIFF_SIMILAR = 0.3; // 공통 낱말이 짧은 쪽의 이만큼도 안 되면 거의 다 바뀐 것이라 칠하지 않는다

// 겹친 곳의 두 쪽을 낱말 단위로 비교해, 쪽마다 줄별 토막 [{ text, changed }]을 돌려준다. 칠할 만하지 않으면 null
function diffWords(mineLines, theirLines) {
  if (!mineLines.length || !theirLines.length) return null;
  const a = mineLines.join('\n').match(WORD_TOKEN) || [];
  const b = theirLines.join('\n').match(WORD_TOKEN) || [];
  const n = a.length;
  const m = b.length;
  if (!n || !m || n * m > WORD_DIFF_MAX) return null;
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const changedA = new Array(n).fill(true);
  const changedB = new Array(m).fill(true);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) {
      changedA[i++] = false;
      changedB[j++] = false;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  const words = (tokens) => tokens.filter((t) => !isSpaceToken(t)).length;
  const common = a.filter((t, i) => !isSpaceToken(t) && !changedA[i]).length;
  if (common / Math.min(words(a), words(b)) < WORD_DIFF_SIMILAR) return null;
  return { mine: wordLines(a, changedA), theirs: wordLines(b, changedB) };
}

// 토막을 줄별로 나누고, 같은 표시가 이어지면 하나로 붙인다. 띄어쓰기는 앞뒤가 모두 달라진 낱말일 때만 함께 칠한다
function wordLines(tokens, changed) {
  const lines = [[]];
  tokens.forEach((token, i) => {
    if (token === '\n') {
      lines.push([]);
      return;
    }
    let mark = changed[i];
    if (isSpaceToken(token)) mark = Boolean(changed[i - 1] && changed[i + 1] && tokens[i - 1] !== '\n' && tokens[i + 1] !== '\n');
    const line = lines.at(-1);
    const last = line.at(-1);
    if (last && last.changed === mark) last.text += token;
    else line.push({ text: token, changed: mark });
  });
  return lines;
}

export function createConflictView({ parts, theirsLabel, onDone = () => {}, onCancel = () => {} }) {
  const uid = ++conflictCount;
  const conflicts = parts.map((part, index) => (part.kind === 'conflict' ? index : -1)).filter((index) => index >= 0);
  const picks = {}; // 조각 번호 → 'mine' | 'theirs' | 'both'
  const marked = parts.some((part) => part.marks?.some(Boolean));

  const el = document.createElement('section');
  el.className = 'memo-conflict';
  el.setAttribute('aria-labelledby', `memo-conflict-title-${uid}`);
  el.innerHTML = `
    <h4 class="memo-conflict-title" id="memo-conflict-title-${uid}" tabindex="-1">다른 곳에서 고친 부분과 겹쳐요</h4>
    <p class="memo-conflict-desc">겹친 곳마다 남길 글을 고르세요. 다 고르면 편집기에 넣고, 다듬은 뒤 다시 저장해요.</p>
    <p class="memo-conflict-legend" hidden><span class="memo-conflict-legend-mark is-theirs"></span>다른 곳에서 고쳐 저절로 들어간 줄 <span class="memo-conflict-legend-mark is-mine"></span>이 기기에서 고친 줄</p>
    <div class="memo-conflict-bulk" hidden>
      <span class="memo-conflict-bulk-label">남은 겹친 곳 한꺼번에</span>
      <button type="button" class="memo-conflict-action" data-bulk="mine" aria-label="남은 겹친 곳을 모두 현재(이 기기에서 쓴 글)로 수락">현재 수락</button>
      <button type="button" class="memo-conflict-action is-theirs" data-bulk="theirs" aria-label="남은 겹친 곳을 모두 수신(다른 곳의 글)으로 수락">수신 수락</button>
    </div>
    <div class="memo-conflict-file" role="group" aria-label="메모 전체"></div>
    <div class="memo-conflict-foot">
      <span class="memo-conflict-left" aria-live="polite"></span>
      <div class="memo-conflict-buttons">
        <button type="button" class="btn btn-sm" data-action="conflict-cancel">취소</button>
        <button type="button" class="btn btn-sm btn-primary" data-action="conflict-done" disabled>편집기에 넣기</button>
      </div>
    </div>`;
  const file = el.querySelector('.memo-conflict-file');
  const left = el.querySelector('.memo-conflict-left');
  const done = el.querySelector('[data-action="conflict-done"]');
  const bulk = el.querySelector('.memo-conflict-bulk');
  el.querySelector('.memo-conflict-legend').hidden = !marked;

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // 한 줄: 줄 번호 칸 + 글 칸. text가 토막 배열이면 달라진 낱말을 칠한다. 빈 줄도 높이를 지키도록 글 칸을 비워 두지 않는다
  function row(number, text, className = '', origin = '') {
    const line = make('div', `memo-conflict-line ${className}${origin ? ` is-from-${origin}` : ''}`.trim());
    if (origin) line.title = LINE_ORIGIN[origin];
    const cell = make('span', 'memo-conflict-text');
    if (Array.isArray(text)) {
      for (const piece of text) cell.append(piece.changed ? make('mark', 'memo-conflict-word', piece.text) : piece.text);
      if (!text.length) cell.textContent = '​';
    } else {
      cell.textContent = text === '' ? '​' : text;
    }
    line.append(make('span', 'memo-conflict-num', number === null ? '' : String(number)), cell);
    return line;
  }

  // 충돌 표시 줄: 기호만 고정폭으로 쓰고(고정폭 글꼴에는 한글이 없다), 줄 오른쪽에 그 쪽을 남기는 버튼을 둔다
  const PICKS = {
    mine: { label: '현재 수락', name: `현재 수락: ${CONFLICT_MINE}을 남겨요` },
    both: { label: '모두 수락', name: '모두 수락: 두 글을 다 남겨요 (이 기기의 글 다음에 다른 곳의 글)' },
    theirs: { label: '수신 수락', name: `수신 수락: ${theirsLabel}을 남겨요` },
  };

  function marker(sign, name, className, index, pick) {
    const line = make('div', `memo-conflict-line is-marker ${className}`);
    const cell = make('span', 'memo-conflict-text');
    const label = make('span', 'memo-conflict-marker-label');
    label.append(make('span', 'memo-conflict-sign', sign));
    if (name) label.append(` ${name}`);
    const button = make('button', 'memo-conflict-action', PICKS[pick].label);
    button.type = 'button';
    button.dataset.pick = pick;
    button.dataset.index = String(index);
    button.setAttribute('aria-label', PICKS[pick].name);
    cell.append(label, button);
    line.append(make('span', 'memo-conflict-num', ''), cell);
    return line;
  }

  function resolvedBar(index) {
    const bar = make('div', 'memo-conflict-resolved');
    const label = { mine: '현재를 수락했어요', theirs: '수신을 수락했어요', both: '모두 수락했어요' }[picks[index]];
    const undo = make('button', 'memo-conflict-action', '다시 고르기');
    undo.type = 'button';
    undo.dataset.undo = String(index);
    bar.append(make('span', 'memo-conflict-resolved-label', label), undo);
    return bar;
  }

  function render() {
    const rows = [];
    let number = 1;
    parts.forEach((part, index) => {
      // 바뀌지 않은 줄도 접지 않고 다 보인다 (상자 안에서 넘겨 본다)
      if (part.kind === 'same') {
        const marks = part.marks || [];
        part.lines.forEach((text, i) => rows.push(row(number++, text, '', marks[i])));
        return;
      }
      const chosen = picks[index];
      const block = make('div', `memo-conflict-block${chosen ? ' is-resolved' : ''}`);
      if (chosen) {
        block.append(resolvedBar(index));
        const lines = chosen === 'mine' ? part.mineLines : chosen === 'theirs' ? part.theirLines : [...part.mineLines, ...part.theirLines];
        if (!lines.length) block.append(row(null, '이 부분을 지웠어요', 'is-note'));
        lines.forEach((text) => block.append(row(number++, text, 'is-picked')));
      } else {
        // 아직 고르지 않은 곳의 줄 번호는 현재 쪽을 고른 것으로 치고 매긴다 (수신 쪽도 같은 번호에서 시작한다)
        block.setAttribute('role', 'group');
        block.setAttribute('aria-label', `겹친 곳 ${conflicts.indexOf(index) + 1}`);
        const words = diffWords(part.mineLines, part.theirLines);
        const side = (text, className, pieces) => (text === '' ? ['(빈 줄)', `${className} is-note`] : [pieces || text, className]);
        const start = number;
        block.append(marker('<<<<<<<', `현재 · ${CONFLICT_MINE}`, 'is-mine', index, 'mine'));
        if (!part.mineLines.length) block.append(row(null, '(이 쪽에서 지웠어요)', 'is-mine is-note'));
        part.mineLines.forEach((text, i) => block.append(row(start + i, ...side(text, 'is-mine', words?.mine[i]))));
        block.append(marker('=======', '', 'is-split', index, 'both'));
        if (!part.theirLines.length) block.append(row(null, '(이 쪽에서 지웠어요)', 'is-theirs is-note'));
        part.theirLines.forEach((text, i) => block.append(row(start + i, ...side(text, 'is-theirs', words?.theirs[i]))));
        block.append(marker('>>>>>>>', `수신 · ${theirsLabel}`, 'is-theirs', index, 'theirs'));
        number += part.mineLines.length;
      }
      rows.push(block);
    });
    // 다시 그려도 상자에서 보던 자리를 지킨다
    const scrollTop = file.scrollTop;
    file.replaceChildren(...rows);
    file.scrollTop = scrollTop;
    const remaining = conflicts.filter((index) => !picks[index]).length;
    left.textContent = remaining ? `겹친 곳 ${conflicts.length}곳 중 ${remaining}곳이 남았어요` : '다 골랐어요';
    bulk.hidden = conflicts.length < 2 || remaining < 2;
    done.disabled = remaining > 0;
  }

  el.addEventListener('click', (e) => {
    const all = e.target.closest('[data-bulk]');
    if (all) {
      for (const index of conflicts) picks[index] ??= all.dataset.bulk;
      render();
      done.focus();
      return;
    }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      picks[Number(pick.dataset.index)] = pick.dataset.pick;
      render();
      // 다음에 고를 곳으로 옮긴다 (없으면 편집기에 넣기)
      (el.querySelector('.memo-conflict-action[data-pick]') || done).focus();
      return;
    }
    const undo = e.target.closest('[data-undo]');
    if (undo) {
      delete picks[Number(undo.dataset.undo)];
      render();
      el.querySelector(`[data-pick][data-index="${undo.dataset.undo}"]`)?.focus();
      return;
    }
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'conflict-cancel') onCancel();
    // joinParts는 겹친 곳만 센 번호를 넘기므로, 조각 자체로 고른 것을 찾는다
    else if (action === 'conflict-done' && !done.disabled) onDone(joinParts(parts, (part) => picks[parts.indexOf(part)]));
  });

  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  });

  render();
  return {
    el,
    // 붙인 뒤에 부른다: 제목에 초점을 두고, 상자를 첫 겹친 곳이 위에서 두 줄 아래에 오도록 넘긴다.
    // keepScroll: 고르던 중에 다른 곳에 갔다 돌아올 때는 상자에서 보던 자리를 그대로 둔다
    focus({ keepScroll = false } = {}) {
      el.querySelector('.memo-conflict-title').focus({ preventScroll: true });
      if (keepScroll) return;
      const first = file.querySelector('.memo-conflict-block');
      const line = file.querySelector('.memo-conflict-line');
      if (first && line) file.scrollTop = Math.max(0, first.offsetTop - line.offsetHeight * 2);
    },
  };
}

// ---------- 변경 사항 ----------
// 저장한 메모(before)와 지금 글(after)을 줄 단위로 비교해 container에 그린다 (편집기의 '변경 사항', 커밋 창).
// GitHub의 변경 보기처럼 줄 번호 두 칸(저장한 메모 · 지금 글)을 두고, 지운 줄은 빨강(−), 더한 줄은 초록(+)으로 칠한다.
// 고친 줄 안에서 달라진 낱말은 더 짙게 칠한다 (겹친 곳 고르기의 diffWords를 같이 쓴다).
// 바뀌지 않은 줄은 변경 앞뒤로 DIFF_CONTEXT줄만 보이고 나머지는 접어 둔다 (누르면 그 자리에 펼친다).
// stats: 맨 위에 '+3 −1' 한 줄을 둘지 (커밋 창은 접는 제목에 따로 보여 주므로 끈다). 돌려주는 값: { added, removed }
const DIFF_CONTEXT = 3;
const DIFF_SIGN = { add: '+', del: '−', same: '' };
const DIFF_SR = { add: '더한 줄: ', del: '지운 줄: ', same: '' }; // 색과 기호를 못 보는 화면 읽기 도구에 알린다

// '+3 −1' (화면 읽기 도구에는 '3줄 더하고 1줄 지움')
export function diffStats(added, removed) {
  const stats = document.createElement('span');
  stats.className = 'memo-diff-stats';
  const add = document.createElement('span');
  add.className = 'memo-diff-stat is-add';
  add.textContent = `+${added}`;
  const del = document.createElement('span');
  del.className = 'memo-diff-stat is-del';
  del.textContent = `−${removed}`;
  for (const node of [add, del]) node.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.className = 'sr-only';
  label.textContent = `${added}줄 더하고 ${removed}줄 지움`;
  stats.append(add, ' ', del, label);
  return stats;
}

export function renderMemoDiff(container, before, after, { stats = true } = {}) {
  const { added, removed, parts } = diffMemo(before, after);
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  if (!added && !removed) {
    container.replaceChildren(make('p', 'memo-preview-note', before ? '저장한 메모와 같아요. 바뀐 줄이 없어요.' : '아직 쓴 내용이 없어요.'));
    return { added, removed };
  }

  // 한 줄: 줄 번호 두 칸 + 기호 + 글. text가 토막 배열이면 달라진 낱말을 칠한다. 빈 줄도 높이를 지키도록 글 칸을 비워 두지 않는다
  const row = (kind, oldNo, newNo, text) => {
    const line = make('div', `memo-diff-line is-${kind}`);
    const cell = make('span', 'memo-diff-text');
    if (DIFF_SR[kind]) cell.append(make('span', 'sr-only', DIFF_SR[kind]));
    if (Array.isArray(text)) {
      for (const piece of text) cell.append(piece.changed ? make('mark', 'memo-diff-word', piece.text) : piece.text);
      if (!text.length) cell.append('​');
    } else {
      cell.append(text === '' ? '​' : text);
    }
    // 줄 번호와 기호는 눈으로 보는 자리표다. 화면 읽기 도구가 번호 둘을 붙여 '66'처럼 읽지 않게 숨기고, 줄의 종류는 글 칸의 안내로 알린다
    const old = make('span', 'memo-diff-num', oldNo ? String(oldNo) : '');
    const next = make('span', 'memo-diff-num', newNo ? String(newNo) : '');
    const sign = make('span', 'memo-diff-sign', DIFF_SIGN[kind]);
    for (const node of [old, next, sign]) node.setAttribute('aria-hidden', 'true');
    line.append(old, next, sign, cell);
    return line;
  };

  // 접어 둔 같은 줄: 누르면 그 자리에 펼치고, 펼친 첫 줄로 포커스를 옮긴다 (누른 버튼이 사라져 포커스가 튕기지 않게)
  const gap = (rows) => {
    const button = make('button', 'memo-diff-gap', `바뀌지 않은 ${rows.length}줄 펼치기`);
    button.type = 'button';
    button.addEventListener('click', () => {
      rows[0].tabIndex = -1;
      button.replaceWith(...rows);
      rows[0].focus({ preventScroll: true });
    });
    return button;
  };

  const file = make('div', 'memo-diff-file');
  file.setAttribute('role', 'group');
  file.setAttribute('aria-label', '저장한 메모와 바뀐 줄');
  // 줄 번호 칸은 가장 큰 줄 번호의 자릿수만큼만 둔다 (memo.css의 --diff-num-width)
  const lastLine = Math.max(before.split('\n').length, after.split('\n').length);
  file.style.setProperty('--diff-digits', String(String(lastLine).length));
  parts.forEach((part, index) => {
    if (part.kind === 'same') {
      const rows = part.lines.map((text, k) => row('same', part.oldStart + k + 1, part.newStart + k + 1, text));
      // 맨 앞 조각은 뒤쪽만, 맨 뒤 조각은 앞쪽만, 가운데는 앞뒤를 남긴다. 접을 줄이 한 줄뿐이면 접지 않는다
      const head = index === 0 ? 0 : DIFF_CONTEXT;
      const tail = index === parts.length - 1 ? 0 : DIFF_CONTEXT;
      if (rows.length - head - tail < 2) {
        file.append(...rows);
        return;
      }
      file.append(...rows.slice(0, head), gap(rows.slice(head, rows.length - tail)), ...rows.slice(rows.length - tail));
      return;
    }
    const words = diffWords(part.removed, part.added);
    part.removed.forEach((text, k) => file.append(row('del', part.oldStart + k + 1, null, words?.mine[k] ?? text)));
    part.added.forEach((text, k) => file.append(row('add', null, part.newStart + k + 1, words?.theirs[k] ?? text)));
  });

  const nodes = [];
  if (stats) {
    const summary = make('p', 'memo-diff-summary');
    summary.append(diffStats(added, removed), make('span', 'memo-diff-desc', before ? '저장한 메모와 비교' : '새 메모'));
    nodes.push(summary);
  }
  container.replaceChildren(...nodes, file);
  return { added, removed };
}

// ---------- 커밋 창 ----------
// GitHub에 커밋하기 전에 커밋 메시지를 정한다 (GitHub 웹 편집기의 'Commit changes' 창과 같다).
// 첫 줄(커밋 메시지)에는 기본 메시지를 채워 전부 골라 두어, 그대로 두거나 바로 덮어쓸 수 있다. 자세한 설명은 쓰고 싶을 때만 쓴다.
// before가 문자열이면 바뀐 줄을 접어 두고 펼쳐 볼 수 있다 (renderMemoDiff). null이면(이미 저장한 메모를 다시 올릴 때) 보이지 않는다.
// note: 바뀐 줄 아래에 덧붙이는 한 줄 (예: 아직 올리지 않은 메모를 올린다는 안내).
// defaultSummary: 기본 첫 줄 (부른 쪽이 저장소에 파일이 있는지 짐작해 '메모 추가'·'메모 수정'을 고른다).
// 돌려주는 값: { confirmed: 커밋을 눌렀는지, summary, description }. 첫 줄을 기본 메시지 그대로 두었거나 비웠으면 summary는 빈 문자열이다
// (그때 '추가·수정'은 커밋하는 순간 저장소에 파일이 있는지 보고 다시 정한다). 취소해도 쓴 글을 돌려주어, 다음에 열 때 이어 쓰게 한다.
// 커밋을 누르면 곧바로 끝나므로, 부른 쪽은 이어서 바로(기다리는 일 없이) GitHub 연결 팝업을 열 수 있다 (브라우저는 누른 직후에만 팝업을 허락한다)
let commitDialogCount = 0;

export function openCommitDialog({
  title = 'GitHub에 커밋',
  target = '', // 어디에 커밋하는지 (예: owner/repo · fe-1.md)
  defaultSummary,
  summary = '',
  description = '',
  before = null,
  after = '',
  note = '',
  cancelLabel = '취소',
}) {
  const uid = ++commitDialogCount;
  const dialog = document.createElement('dialog');
  dialog.className = 'confirm-dialog memo-commit-dialog';
  dialog.setAttribute('aria-labelledby', `memo-commit-title-${uid}`);
  dialog.innerHTML = `
    <form class="memo-commit-form" novalidate>
      <h2 id="memo-commit-title-${uid}"></h2>
      <p class="memo-commit-target"></p>
      <details class="memo-commit-changes" hidden>
        <summary><span class="memo-commit-changes-label">바뀐 줄 보기</span></summary>
        <div class="memo-commit-diff"></div>
      </details>
      <p class="memo-commit-extra" hidden></p>
      <label class="memo-commit-field">
        <span class="memo-commit-label">커밋 메시지</span>
        <input type="text" class="memo-commit-input" name="summary" maxlength="200" autocomplete="off" spellcheck="false" enterkeyhint="next">
      </label>
      <label class="memo-commit-field">
        <span class="memo-commit-label">자세한 설명 <span class="memo-commit-optional">(선택)</span></span>
        <textarea class="memo-commit-input" name="description" rows="3" maxlength="2000" spellcheck="false" placeholder="무엇을 왜 고쳤는지 덧붙여 보세요"></textarea>
      </label>
      <div class="confirm-buttons">
        <button type="button" class="btn" data-answer="cancel"></button>
        <button type="button" class="btn btn-primary" data-answer="commit" title="커밋 (${MOD}+Enter)">커밋</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const summaryInput = form.elements.summary;
  const descriptionInput = form.elements.description;
  dialog.querySelector('h2').textContent = title;
  const targetLine = dialog.querySelector('.memo-commit-target');
  targetLine.textContent = target;
  targetLine.hidden = !target;
  dialog.querySelector('[data-answer="cancel"]').textContent = cancelLabel;
  summaryInput.placeholder = defaultSummary; // 비우고 커밋하면 이 기본 메시지로 커밋한다
  summaryInput.value = summary || defaultSummary;
  descriptionInput.value = description;

  if (typeof before === 'string') {
    const details = dialog.querySelector('.memo-commit-changes');
    const { added, removed } = renderMemoDiff(dialog.querySelector('.memo-commit-diff'), before, after, { stats: false });
    if (added || removed) {
      details.hidden = false;
      details.querySelector('summary').append(diffStats(added, removed));
    }
  }
  const extra = dialog.querySelector('.memo-commit-extra');
  extra.textContent = note;
  extra.hidden = !note;

  return new Promise((resolve) => {
    let confirmed = false;
    const commit = () => {
      confirmed = true;
      dialog.close();
    };
    // 커밋은 '커밋' 버튼과 Ctrl+Enter(맥은 Cmd+Enter)로만 한다. 이 창은 편집기의 Ctrl+Enter로도 열리는데, 쓰다가 잘못 누른 키라면
    // 손은 계속 메모를 쓰는 중이다. 이어 친 글이 첫 줄을 덮어쓰고 다음 Enter로 커밋되지 않도록, 첫 줄에서 Enter를 누르면
    // (폼의 암묵적 제출) 커밋하지 않고 자세한 설명으로 넘어간다. 한글 조합을 끝내는 Enter도 이 길로 오므로 키 이벤트 대신 제출을 막는다
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (dialog.open && document.activeElement === summaryInput) descriptionInput.focus();
    });
    dialog.querySelector('[data-answer="commit"]').addEventListener('click', commit);
    dialog.querySelector('[data-answer="cancel"]').addEventListener('click', () => dialog.close());
    // Ctrl+Enter는 창을 연 뒤 Ctrl(Cmd)을 한 번이라도 뗐거나 새로 눌렀을 때만 커밋한다. 창을 연 Ctrl+Enter에서 손을 떼지 않은 채
    // Enter를 또 누르거나(줄을 바꾸려다 잘못 누른 키를 이어 누르는 등) 키를 누르고 있어 반복되는 입력으로는 커밋하지 않는다.
    // 뗀 것은 Ctrl 없이 온 키·포인터 입력(Ctrl을 뗄 때의 keyup 포함)으로, 새로 누른 것은 반복이 아닌 Ctrl 입력으로 안다
    // (누르고 있는 Ctrl은 반복 입력으로만 오고, 맥은 Cmd를 반복해 보내지 않는다)
    let modifierFresh = false;
    const watchModifier = (e) => {
      if (!e.ctrlKey && !e.metaKey) modifierFresh = true;
      else if ((e.key === 'Control' || e.key === 'Meta') && !e.repeat) modifierFresh = true;
    };
    dialog.addEventListener('keyup', watchModifier);
    dialog.addEventListener('pointerdown', watchModifier);
    dialog.addEventListener('keydown', (e) => {
      watchModifier(e);
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
      e.preventDefault();
      if (modifierFresh && !e.repeat) commit();
    });
    // 확인 창과 달리 바깥을 눌러도 닫지 않는다 (설명을 쓰다 글자를 고르며 창 밖에서 손을 떼도 닫히지 않게). Esc와 버튼으로 닫는다
    dialog.addEventListener('close', () => {
      const typed = summaryInput.value.trim();
      dialog.remove();
      resolve({ confirmed, summary: typed === defaultSummary ? '' : typed, description: descriptionInput.value.trim() });
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    summaryInput.focus();
    summaryInput.select();
  });
}
