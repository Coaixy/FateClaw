import {
  buildUserPastedBoardRequest,
  type UserPastedBoardInput,
  type UserPastedBoardRequest,
} from './pasted-board-input';

type SendUserPastedBoardMessage = (
  content: string,
  request: Pick<UserPastedBoardRequest, 'inputKind' | 'pastedBoard'>,
) => Promise<boolean>;

// A false result is safe to edit. A true result includes admission still
// being reconciled by the chat hook, which must never trigger a second POST.
export async function startUserPastedBoardSubmission({
  pastedBoard,
  sendMessage,
}: {
  pastedBoard: UserPastedBoardInput;
  sendMessage: SendUserPastedBoardMessage;
}): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    return false;
  const request = buildUserPastedBoardRequest(pastedBoard);
  return sendMessage(request.content, {
    inputKind: request.inputKind,
    pastedBoard: request.pastedBoard,
  });
}
