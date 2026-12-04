// Order matters: Edge and Opera also say "Chrome", Chrome also says "Safari",
// and Android also says "Linux".
const BROWSERS: [RegExp, string][] = [
	[/\bEdg(e|A|iOS)?\//, "Edge"],
	[/\b(OPR|Opera)\//, "Opera"],
	[/\bFirefox\/|\bFxiOS\//, "Firefox"],
	[/\bChrome\/|\bCriOS\//, "Chrome"],
	[/\bVersion\/[\d.]+.*\bSafari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
	[/\bAndroid\b/, "Android"],
	[/\biPhone\b/, "iPhone"],
	[/\biPad\b/, "iPad"],
	[/\bCrOS\b/, "ChromeOS"],
	[/\bMac OS X\b|\bMacintosh\b/, "macOS"],
	[/\bWindows\b/, "Windows"],
	[/\bLinux\b/, "Linux"],
];

function firstMatch(text: string, table: [RegExp, string][]): string | null {
	return table.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** A short device label such as "Chrome on Linux" from a browser's user-agent string. */
export function deviceName(userAgent: string | null | undefined): string {
	const text = userAgent?.trim();
	if (!text) return "Unknown device";
	const browser = firstMatch(text, BROWSERS);
	const system = firstMatch(text, SYSTEMS);
	if (browser && system) return `${browser} on ${system}`;
	if (browser || system) return (browser ?? system) as string;
	// Not a browser (a script or an app): its first product token, e.g. "curl"
	return text.split(/[\s/]/)[0] || "Unknown device";
}
