/** Shared direct-exec validation contract for the MCP Worker and Host Agent. */
export declare const LEGACY_EXECUTABLES: readonly string[];
export declare const INSPECTION_EXECUTABLES: readonly string[];
export declare const HOST_EXECUTABLES: readonly string[];
export declare function validateHostExecArgv(argv: readonly string[]): boolean;
