interface ArtifactViewport {
  height: number;
  top: number;
  paddingTop: number;
  paddingBottom: number;
  borderTop: number;
  scrollTop: number;
}

export function getArtifactHeightBudget(
  viewport: ArtifactViewport,
  previewContentTop?: number,
): number {
  let height = viewport.height - viewport.paddingTop - viewport.paddingBottom;
  if (previewContentTop !== undefined) {
    const contentOffset =
      previewContentTop -
      viewport.top +
      viewport.scrollTop -
      viewport.borderTop;
    height -= Math.max(0, contentOffset - viewport.paddingTop);
  }
  return Math.max(1, height - 48);
}
