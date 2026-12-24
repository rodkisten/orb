/** Shared direct-exec validation contract. */
export declare const RUNTIME_EXECUTABLES: readonly string[];
export declare const SUBCOMMAND_EXECUTABLES: readonly string[];
export declare const INSPECTION_EXECUTABLES: readonly string[];
export declare const HOST_EXECUTABLES: readonly string[];
export declare function safePath(value: unknown): boolean;
export declare function validateHostExecArgv(argv: readonly string[]): boolean;
