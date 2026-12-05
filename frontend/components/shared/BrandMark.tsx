import Image from "next/image";

/** The Cognolith logo at icon size: beside the product name in headers, and as the assistant's chat avatar. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <Image
      src="/icons/icon-192.png"
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-md"
      priority={size === 22}
    />
  );
}
