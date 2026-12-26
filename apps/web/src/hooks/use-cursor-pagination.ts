import { useCallback, useState } from "react";

export interface CursorPaginationState {
  readonly cursor: string;
  readonly cursorHistory: readonly string[];
  readonly goNext: () => void;
  readonly goPrevious: () => void;
  readonly hasNext: boolean;
  readonly limit: number;
  readonly nextCursor: string | null;
  readonly page: number;
  readonly resetPagination: (nextLimit?: number) => void;
  readonly setPageInfo: (hasNext: boolean, nextCursor: string | null) => void;
}

export function useCursorPagination(
  defaultLimit = 15,
): CursorPaginationState {
  const [limit, setLimit] = useState(defaultLimit);
  const [page, setPage] = useState(1);
  const [cursorHistory, setCursorHistory] = useState<readonly string[]>([""]);
  const [hasNext, setHasNext] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const cursor = cursorHistory[page - 1] ?? "";

  const resetPagination = useCallback((nextLimit?: number) => {
    setPage(1);
    setCursorHistory([""]);
    setHasNext(false);
    setNextCursor(null);
    if (nextLimit !== undefined) setLimit(nextLimit);
  }, []);

  const setPageInfo = useCallback(
    (nextHasNext: boolean, nextToken: string | null) => {
      setHasNext(nextHasNext);
      setNextCursor(nextToken);
    },
    [],
  );

  const goNext = useCallback(() => {
    if (nextCursor === null) return;
    setCursorHistory((prev) => [...prev.slice(0, page), nextCursor]);
    setPage((prev) => prev + 1);
  }, [nextCursor, page]);

  const goPrevious = useCallback(() => {
    if (page <= 1) return;
    setPage((prev) => prev - 1);
  }, [page]);

  return {
    cursor,
    cursorHistory,
    goNext,
    goPrevious,
    hasNext,
    limit,
    nextCursor,
    page,
    resetPagination,
    setPageInfo,
  };
}
