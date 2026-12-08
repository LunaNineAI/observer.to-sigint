import Image from "next/image";

type BrandMarkProps = {
  size?: number;
};

export function BrandMark({ size = 28 }: BrandMarkProps) {
  return (
    <span className="brand-image">
      <Image className="brand-image-light" src="/brand/mark-accent-light.png" alt="" width={size} height={size} />
      <Image className="brand-image-dark" src="/brand/mark-accent-dark.png" alt="" width={size} height={size} aria-hidden="true" />
    </span>
  );
}
