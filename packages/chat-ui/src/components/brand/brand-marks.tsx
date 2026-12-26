/** The web app supplies the local artwork. Sizes come from the calling surface. */
export function BrandSeal({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: 'inline-block',
        flexShrink: 0,
        background: "url('/art/mark.webp') center / contain no-repeat",
      }}
    />
  );
}
