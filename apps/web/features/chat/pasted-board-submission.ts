import {
  buildUserPastedBoardRequest,
  type UserPastedBoardInput,
  type UserPastedBoardRequest,
} from './pasted-board-input';

type SendUserPastedBoardMessage = (
  content: string,
  request: Pick<UserPastedBoardRequest, 'inputKind' | 'pastedBoard'>,
) => Promise<boolean>;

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
