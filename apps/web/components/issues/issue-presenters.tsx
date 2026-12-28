import type {
  IssueAuthorDto,
  IssueDto,
  IssueEntryDto,
} from '@fateclaw/contracts';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
type Translate = ReturnType<typeof useI18n>['t'];

export function issueAuthorText(author: IssueAuthorDto, t: Translate) {
  return author.kind === 'official'
    ? t('letfate.official')
    : author.participant_number === 0
      ? t('letfate.author')
      : t('letfate.participant', { n: author.participant_number ?? 0 });
}

export function issueEventText(entry: IssueEntryDto, t: Translate) {
  if (entry.type === 'comment') return '';
  return t(
    'letfate.' +
      (entry.type === 'closed' && entry.close_reason
        ? entry.close_reason
        : entry.type),
  );
}
export function IssueStateBadge({ issue }: { issue: IssueDto }) {
  const { t } = useI18n();
  const status =
    issue.state === 'closed'
      ? (issue.close_reason ?? issue.state)
      : (issue.labels.at(-1) ?? issue.state);
  return <span>{t('letfate.' + status)}</span>;
}
