# python -m unittest discover tests 로 돌린다 (설치할 것 없음)
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, datetime
from io import StringIO
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import send_mail  # noqa: E402
from send_mail import KST  # noqa: E402

WEEKDAYS = {0, 1, 2, 3, 4}


class RunTest(unittest.TestCase):
    """임시 폴더에 목차를 두고 그 안에서 돌린다. 저장소의 progress.json을 건드리지 않도록."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for area, count in (('fe', 9), ('be', 3)):
            toc = root / send_mail.AREAS[area]['toc']
            toc.parent.mkdir(parents=True)
            toc.write_text(''.join(f'- [질문 {i}](contents/{area}-{i}.md)\n' for i in range(1, count + 1)),
                           encoding='utf-8')
        cwd = os.getcwd()
        os.chdir(root)
        self.addCleanup(os.chdir, cwd)  # 임시 폴더를 지우기 전에 빠져나온다

        # 12/2(수) 실행이 빠져서 12/2 질문이 밀려 있다
        self.progress = {
            'sent': ['fe-1', 'fe-2'],
            'today': {'date': '2026-12-01', 'id': 'fe-2'},
            'next': {'2026-12-02': 'fe-3', '2026-12-03': 'fe-4', '2026-12-04': 'fe-5'},
        }

    def run_on(self, today, **kwargs):
        with redirect_stdout(StringIO()):
            send_mail.run(self.progress, today, WEEKDAYS, no_mail=True, **kwargs)

    def test_발송_시각_뒤에는_밀린_질문과_오늘_질문을_보낸다(self):
        self.run_on(date(2026, 12, 3))
        self.assertEqual(self.progress['sent'], ['fe-1', 'fe-2', 'fe-3', 'fe-4'])
        self.assertEqual(self.progress['today'], {'date': '2026-12-03', 'id': 'fe-4'})
        self.assertNotIn('2026-12-03', self.progress['next'])

    def test_발송_시각_전에는_밀린_질문만_보내고_오늘_질문은_남겨_둔다(self):
        self.run_on(date(2026, 12, 3), hold_today=True)
        self.assertEqual(self.progress['sent'], ['fe-1', 'fe-2', 'fe-3'])
        self.assertEqual(self.progress['today'], {'date': '2026-12-02', 'id': 'fe-3'})
        self.assertEqual(self.progress['next']['2026-12-03'], 'fe-4')

        # 발송 시각 뒤의 실행이 남겨 둔 질문을 보낸다
        self.run_on(date(2026, 12, 3))
        self.assertEqual(self.progress['sent'], ['fe-1', 'fe-2', 'fe-3', 'fe-4'])
        self.assertEqual(self.progress['today'], {'date': '2026-12-03', 'id': 'fe-4'})

    def test_발송_시각_전에_오늘_질문을_처음_정해도_보내지_않고_남겨_둔다(self):
        del self.progress['next']['2026-12-03']
        self.run_on(date(2026, 12, 3), hold_today=True)
        self.assertIn('2026-12-03', self.progress['next'])
        self.assertNotIn(self.progress['next']['2026-12-03'], self.progress['sent'])


class MainTest(unittest.TestCase):
    """실행 방식과 시각에 따라 어떤 발송을 하는지"""

    def main_at(self, now, *argv, **env):
        class FixedDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return now

        env = {'GITHUB_EVENT_NAME': '', 'MAIL_MODE': '', 'MAIL_DAYS': '', 'MAIL_TIME': '07:00', **env}
        with mock.patch.dict(os.environ, env), \
                mock.patch.object(sys, 'argv', ['send_mail.py', *argv]), \
                mock.patch.object(send_mail, 'datetime', FixedDatetime), \
                mock.patch.object(send_mail, 'load_progress', return_value={}), \
                mock.patch.object(send_mail, 'run') as run, \
                mock.patch.object(send_mail, 'run_test') as run_test:
            send_mail.main()
        return run, run_test

    def test_수동_실행은_테스트_발송이다(self):
        run, run_test = self.main_at(datetime(2026, 12, 3, 10, 0, tzinfo=KST), GITHUB_EVENT_NAME='workflow_dispatch')
        run_test.assert_called_once()
        run.assert_not_called()

    def test_발송_방식이_scheduled인_수동_실행은_정식_발송이다(self):
        run, run_test = self.main_at(datetime(2026, 12, 3, 7, 0, 20, tzinfo=KST),
                                     GITHUB_EVENT_NAME='workflow_dispatch', MAIL_MODE='scheduled')
        run_test.assert_not_called()
        self.assertEqual(run.call_args.args[1], date(2026, 12, 3))
        self.assertFalse(run.call_args.kwargs['hold_today'])

    def test_자정을_넘겨_늦게_돈_정기_실행은_오늘_질문을_남겨_둔다(self):
        run, _ = self.main_at(datetime(2026, 12, 3, 1, 4, tzinfo=KST), GITHUB_EVENT_NAME='schedule')
        self.assertEqual(run.call_args.args[1], date(2026, 12, 3))
        self.assertTrue(run.call_args.kwargs['hold_today'])

    def test_MAIL_TIME이_없으면_시각을_따지지_않는다(self):
        run, _ = self.main_at(datetime(2026, 12, 3, 1, 4, tzinfo=KST), MAIL_TIME='')
        self.assertFalse(run.call_args.kwargs['hold_today'])

    def test_date로_날짜를_정해_돌리면_시각을_따지지_않는다(self):
        run, _ = self.main_at(datetime(2026, 12, 3, 1, 4, tzinfo=KST), '--date', '2026-12-04')
        self.assertEqual(run.call_args.args[1], date(2026, 12, 4))
        self.assertFalse(run.call_args.kwargs['hold_today'])

    def test_MAIL_TIME_형식이_틀리면_멈춘다(self):
        with self.assertRaises(SystemExit):
            self.main_at(datetime(2026, 12, 3, 8, 0, tzinfo=KST), MAIL_TIME='7시')


if __name__ == '__main__':
    unittest.main()
