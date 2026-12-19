// Types de scripts/fingerprints.mjs, écrit en JavaScript pour tourner sans dépendance.
export declare const FINGERPRINT_FILE: string;
export declare function protectedPatterns(root: string): string[];
export declare function filesForPattern(root: string, pattern: string): string[];
export declare function computeFingerprints(root: string): string;
export declare function parseFingerprints(text: string): { patterns: string[]; hashes: Map<string, string> };
export declare function verifyFingerprints(root: string): string[];
