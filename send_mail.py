import argparse
import html
import json
import os
import random
import re
import smtplib
from datetime import date, datetime, time, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path

# 설정
PROGRESS_FILE = 'progress.json'
TEMPLATE_FILE = 'mail_template.html'

# 영역별 목차와 이름. 질문 ID 접두어(fe, be)로 영역을 구분한다.
AREAS = {
    'fe': {'toc': 'frontend/toc.md', 'name': '프론트엔드'},
    'be': {'toc': 'backend/toc.md', 'name': '백엔드'},
}
# 두 영역 모두 남은 질문이 있을 때 백엔드 질문을 보낼 확률
BACKEND_PROBABILITY = 0.2
# 앞으로 보낼 질문을 발송일 몇 번만큼 미리 정해 둘지.
# 앱은 미리 정해 둔 질문으로 알림을 띄우므로, Actions가 늦거나 하루 이틀 빠져도 알림은 제때 온다.
DAYS_AHEAD = 3
# 날짜는 모두 한국 시간 기준이다. Actions 서버는 UTC로 돌아서 그대로 쓰면 하루 전 날짜가 나온다.
# 한국은 서머타임이 없어 고정된 +9시간으로 충분하다.
KST = timezone(timedelta(hours=9))
# MAIL_DAYS 환경 변수에 쓰는 요일 이름 (date.weekday() 순서)
WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']


def area_of(question_id):
    return question_id.split('-')[0]


def get_questions(area):
    content = Path(AREAS[area]['toc']).read_text(encoding='utf-8')
    # - [질문](contents/fe-1.md) 매칭
    pattern = re.compile(rf'-\s*\[(.*?)\]\(contents/({area}-\d+)\.md\)')
    # 제목의 마크다운 이스케이프(\<a> 등)를 벗긴다
    return [(re.sub(r'\\([!-/:-@\[-`{-~])', r'\1', title), file_id)
            for title, file_id in pattern.findall(content)]  # [ (질문제목, "fe-1"), ... ]


def get_titles():
    """{질문 ID: 제목}
    목차에서 질문을 하나도 찾지 못한 영역이 있으면 멈춘다. 목차 형식이 잘못됐을 때
    그 영역의 질문이 모두 빠진 것으로 보고 정해 둔 질문을 지우지 않도록."""
    titles = {}
    for area in AREAS:
        questions = get_questions(area)
        if not questions:
            raise SystemExit(f"{AREAS[area]['toc']}에서 질문을 찾지 못했습니다. 목차 형식을 확인해 주세요.")
        titles.update({file_id: title for title, file_id in questions})
    return titles


# ---------- progress.json ----------
# {
#   "sent": ["fe-1", ...],                          지금까지 보낸 질문 ID (보낸 순서대로)
#   "today": {"date": "2026-11-17", "id": "fe-77"}, 가장 최근에 보낸 질문과 그 발송일
#   "next": {"2026-11-18": "be-22", ...}            앞으로 보낼 질문 (발송일 DAYS_AHEAD번만큼).
#                                                   한 번 정한 질문은 보낼 때까지 바꾸지 않는다
# }
# 웹과 앱은 next와 today로 오늘의 질문을 찾고, 앱은 next로 알림을 미리 예약한다.

def load_progress():
    data = {}
    if Path(PROGRESS_FILE).exists():
        data = json.loads(Path(PROGRESS_FILE).read_text(encoding='utf-8'))
    return {
        'sent': data.get('sent', []),
        'today': data.get('today'),
        'next': data.get('next', {}),
    }


def save_progress(progress):
    data = {
        'sent': progress['sent'],
        'today': progress['today'],
        'next': dict(sorted(progress['next'].items())),
    }
    Path(PROGRESS_FILE).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def pick_question(progress):
    """보낸 적도 없고 앞으로 보낼 예정도 아닌 질문 중 하나를 무작위로 골라 ID를 돌려준다.
    이번 바퀴에 남은 질문이 없으면 다음 바퀴(처음부터 다시) 질문을 고른다.
    sent는 다음 바퀴의 첫 질문을 실제로 보낼 때 비운다 (record_sent)."""
    upcoming = set(progress['next'].values())
    if progress['today']:
        upcoming.add(progress['today']['id'])  # 다시 시작하자마자 방금 보낸 질문이 또 나오지 않도록

    for taken in (set(progress['sent']) | upcoming, upcoming):
        remaining = {
            area: [file_id for _, file_id in get_questions(area) if file_id not in taken]
            for area in AREAS
        }

        if remaining['fe'] and remaining['be']:
            area = 'be' if random.random() < BACKEND_PROBABILITY else 'fe'
        elif remaining['fe']:
            area = 'fe'
        elif remaining['be']:
            area = 'be'
        else:
            continue

        return random.choice(remaining[area])
    return None  # 질문이 DAYS_AHEAD개보다 적을 때만 생긴다


def record_sent(progress, file_id, all_ids):
    """보낸 질문을 sent에 더한다. 모든 질문을 이미 보냈다면 sent를 비우고 처음부터 다시 센다."""
    if set(all_ids) <= set(progress['sent']):
        print("모든 질문을 보냈습니다. 처음부터 다시 시작합니다.")
        progress['sent'] = []
    progress['sent'].append(file_id)


def parse_mail_days(value):
    """MAIL_DAYS (예: "mon,tue,wed,thu,fri")를 요일 번호 집합으로 바꾼다. 비어 있으면 매일 보낸다."""
    if not value.strip():
        return set(range(7))
    days = set()
    for name in value.split(','):
        name = name.strip().lower()
        if name not in WEEKDAYS:
            raise SystemExit(f"MAIL_DAYS에 알 수 없는 요일이 있어요: '{name}' (쓸 수 있는 값: {','.join(WEEKDAYS)})")
        days.add(WEEKDAYS.index(name))
    return days


def mail_dates_after(day, mail_days):
    """day 다음 날부터 발송일을 차례로 끝없이 돌려준다"""
    while True:
        day += timedelta(days=1)
        if day.weekday() in mail_days:
            yield day


def parse_mail_time(value):
    """MAIL_TIME (예: "07:00", 한국 시간)을 time으로 바꾼다. 비어 있으면 None (시각을 따지지 않는다)."""
    if not value.strip():
        return None
    try:
        return time.fromisoformat(value.strip())
    except ValueError:
        raise SystemExit(f"MAIL_TIME 형식이 잘못됐어요: '{value}' (예: 07:00)")


def run(progress, today, mail_days, no_mail=False, hold_today=False):
    """오늘까지 보낼 질문을 보내고, 앞으로 보낼 질문을 DAYS_AHEAD개까지 채운다.
    hold_today면 (발송 시각 전에 돈 실행) 오늘 질문은 남겨 두고 지난 날짜의 질문만 보낸다."""
    key = today.isoformat()
    titles = get_titles()

    # 목차에서 빠진 질문은 정해 둔 날짜에서 뺀다. 빈 날짜는 아래에서 새 질문으로 채운다.
    for day, file_id in list(progress['next'].items()):
        if file_id not in titles:
            print(f"[{file_id.upper()}] 목차에 없는 질문이라 {day} 발송에서 뺍니다.")
            del progress['next'][day]

    # 오늘이 발송일인데 정해 둔 오늘 질문도, 오늘 보낸 질문도 없으면 (새 방식으로 처음 실행하는 날 등) 지금 정한다
    sent_today = progress['today'] and progress['today']['date'] == key
    if today.weekday() in mail_days and key not in progress['next'] and not sent_today:
        picked = pick_question(progress)
        if picked:
            progress['next'][key] = picked

    # 오늘까지 보낼 질문을 날짜 순서대로 보낸다. 실행이 빠진 날의 질문도 함께 보낸다.
    # 발송 시각 전이면 오늘 질문은 남겨 두고 발송 시각 뒤의 실행이 보낸다. 전날 실행이 늦어 자정을 넘겨 돌아도
    # 오늘 메일을 새벽에 보내지 않도록. 지난 날짜의 질문은 이미 늦었으니 기다리지 않고 바로 보낸다.
    last_day = key
    if hold_today:
        last_day = (today - timedelta(days=1)).isoformat()
        if key in progress['next']:
            print(f"[{progress['next'][key].upper()}] 발송 시각 전이라 오늘 질문은 남겨 둡니다.")
    for day in sorted(d for d in progress['next'] if d <= last_day):
        file_id = progress['next'].pop(day)
        send_mail(file_id, titles[file_id], no_mail=no_mail)
        record_sent(progress, file_id, titles)
        progress['today'] = {'date': day, 'id': file_id}
        save_progress(progress)  # 다음 메일이 실패해도 여기까지 보낸 기록은 남긴다

    # 앞으로 보낼 질문을 DAYS_AHEAD개까지 채운다. 이미 정한 질문은 보낼 때까지 바꾸지 않고 빈 날짜만 채운다.
    # 앱이 next를 보고 알림을 미리 예약하므로, 바꾸면 알림과 메일이 어긋난다. 쉬는 날 실행에서도 바뀌는 것이 없다.
    # 그래서 MAIL_DAYS를 바꿔도 이미 정해 둔 날짜는 예전 설정대로 보내고, 새 설정은 빈 날짜부터 적용된다.
    for day in mail_dates_after(today, mail_days):
        if len(progress['next']) >= DAYS_AHEAD:
            break
        if day.isoformat() in progress['next']:
            continue
        picked = pick_question(progress)
        if picked is None:
            print("남은 질문이 없어 더 정하지 못했습니다.")
            break
        progress['next'][day.isoformat()] = picked

    save_progress(progress)


def run_test(progress, today, no_mail=False):
    """테스트 발송: 실제로 받을 질문으로 메일만 보내고 progress.json은 바꾸지 않는다.
    오늘 질문이 있으면 그것을, 없으면(쉬는 날 등) 다음 발송일 질문을 보낸다."""
    key = today.isoformat()
    titles = get_titles()
    if key in progress['next']:
        file_id = progress['next'][key]
    elif progress['today'] and progress['today']['date'] == key:
        file_id = progress['today']['id']
    elif progress['next']:
        file_id = progress['next'][min(progress['next'])]
    else:
        file_id = pick_question(progress)

    if file_id not in titles:
        print("테스트로 보낼 질문이 없습니다.")
        return
    send_mail(file_id, titles[file_id], no_mail=no_mail, test=True)


def send_mail(file_id, title, no_mail=False, test=False):
    """질문 하나를 메일로 보낸다. no_mail이면 보내지 않고 보낼 내용만 출력한다.
    test면 정기 메일과 구분되도록 제목 앞에 [테스트]를 붙인다."""
    subject = f"{'[테스트]' if test else ''}[매일메일] {title}"
    if no_mail:
        print(f"[{file_id.upper()}] (메일 보내지 않음) {subject}")
        return

    # 환경변수로부터 읽어올 값들 (발송할 때만 필요하다)
    email_user = os.environ['EMAIL_USER']
    email_password = os.environ['EMAIL_PASSWORD']
    receiver_email = os.environ['RECEIVER_EMAIL']
    pages_url = os.environ.get('PAGES_URL', '').rstrip('/')  # 예: https://your-id.github.io/your-repo

    area_name = AREAS[area_of(file_id)]['name']
    viewer_url = f"{pages_url}/questions/?q={file_id}" if pages_url else "#"

    # HTML 템플릿 치환
    template = Path(TEMPLATE_FILE).read_text(encoding='utf-8')
    html_body = template.replace('{{question_area}}', area_name)
    html_body = html_body.replace('{{question_id}}', file_id.upper())  # 예: FE-46
    html_body = html_body.replace('{{question_title}}', html.escape(title))
    html_body = html_body.replace('{{viewer_url}}', viewer_url)

    # 이메일 메시지 생성
    msg = MIMEMultipart('alternative')
    msg['Subject'] = subject
    msg['From'] = f"매일메일 <{email_user}>"
    msg['To'] = receiver_email
    msg.attach(MIMEText(html_body, 'html', 'utf-8'))

    # 발송
    with smtplib.SMTP_SSL('smtp.gmail.com', 465) as server:
        server.login(email_user, email_password)
        server.sendmail(email_user, receiver_email, msg.as_string())

    print(f"[{file_id.upper()}] 발송 성공: {subject}")


def main():
    parser = argparse.ArgumentParser(description='오늘의 면접 질문을 메일로 보내고 progress.json을 갱신한다.')
    parser.add_argument('--no-mail', action='store_true',
                        help='메일은 보내지 않고 보낼 내용만 출력한다. progress.json은 그대로 갱신한다 (확인용)')
    parser.add_argument('--date', type=date.fromisoformat,
                        help='오늘을 이 날짜(YYYY-MM-DD, 한국 시간)로 보고 실행한다 (확인용)')
    parser.add_argument('--test', action='store_true',
                        help='테스트 발송: 메일 제목에 [테스트]를 붙이고 progress.json은 바꾸지 않는다. '
                             'Actions 탭에서 발송 방식을 test로 두고 수동 실행하면 이 모드로 돈다')
    args = parser.parse_args()

    now = datetime.now(KST)
    today = args.date or now.date()
    # Actions가 실행 방식을 GITHUB_EVENT_NAME으로 알려 준다. 수동 실행(workflow_dispatch)은 대부분 테스트라서
    # 기록을 남기지 않는다. 그래야 같은 날 정식 발송 때 그 질문을 다시 제대로 받는다.
    # Worker가 발송 시각에 부르는 실행은 발송 방식(MAIL_MODE)을 scheduled로 보내 정식 발송으로 돈다.
    manual_test = (os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch'
                   and os.environ.get('MAIL_MODE') != 'scheduled')
    if args.test or manual_test:
        run_test(load_progress(), today, no_mail=args.no_mail)
        return

    # 메일을 보낼 요일. daily-mail.yml에서 정한다 (예: "mon,tue,wed,thu,fri"). 없으면 매일
    mail_days = parse_mail_days(os.environ.get('MAIL_DAYS', ''))
    # 메일을 보낼 시각. daily-mail.yml에서 정한다 (예: "07:00"). 없거나 --date로 날짜를 정해 돌릴 때는 시각을 따지지 않는다
    mail_time = parse_mail_time(os.environ.get('MAIL_TIME', ''))
    hold_today = args.date is None and mail_time is not None and now.time() < mail_time
    run(load_progress(), today, mail_days, no_mail=args.no_mail, hold_today=hold_today)


if __name__ == '__main__':
    main()
