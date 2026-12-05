import Image from "next/image";

/** The Cognolith logo at icon size, beside the product name in headers. */
export function BrandMark() {
  return <Image src="/icons/icon-192.png" alt="" width={22} height={22} className="size-[22px] shrink-0 rounded-md" priority />;
}
