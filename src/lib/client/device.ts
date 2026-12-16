const systems: [RegExp, string][] = [
	[/iPhone|iPad/, 'iOS'],
	[/Android/, 'Android'],
	[/Mac OS X/, 'macOS'],
	[/Windows/, 'Windows'],
	[/Linux/, 'Linux']
];
// order matters: Edge says Chrome too, and Chrome says Safari
const browsers: [RegExp, string][] = [
	[/Edg\//, 'Edge'],
	[/Firefox\//, 'Firefox'],
	[/Chrome\//, 'Chrome'],
	[/Safari\//, 'Safari']
];

const first = (list: [RegExp, string][], ua: string) => list.find(([re]) => re.test(ua))?.[1];

/** "Chrome on macOS" and the like, as a starting point for a new passkey's name. */
export function guessDeviceName(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent) {
	return [first(browsers, ua), first(systems, ua)].filter(Boolean).join(' on ') || 'Passkey';
}
