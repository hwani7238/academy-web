export interface AttachmentCheckpoint {
    path: string;
    state: "new" | "uncertain" | "uploaded";
    url?: string;
}

export function errorCode(error: unknown) {
    return error && typeof error === "object" && "code" in error ? String(error.code) : "";
}

// A timeout on the final request can occur after Storage has accepted the bytes.
export async function prepareAttachment(
    entry: AttachmentCheckpoint,
    upload: () => Promise<void>,
    readUrl: () => Promise<string>,
    onStage: (stage: "파일 전송" | "파일 주소 확인") => void,
) {
    if (entry.url) return entry.url;
    let retriedUpload = false;
    let retriedLookup = false;
    let transferError: unknown;
    while (true) {
        if (entry.state === "new") {
            onStage("파일 전송");
            try {
                await upload();
                transferError = undefined;
                entry.state = "uploaded";
            } catch (error) {
                if (errorCode(error) !== "storage/retry-limit-exceeded") throw error;
                transferError = error;
                entry.state = "uncertain";
            }
        }

        onStage("파일 주소 확인");
        try {
            entry.url = await readUrl();
            return entry.url;
        } catch (error) {
            const code = errorCode(error);
            if (code === "storage/object-not-found") {
                entry.state = "new";
                if (!retriedUpload) {
                    retriedUpload = true;
                    continue;
                }
                onStage("파일 전송");
                throw transferError ?? error;
            } else if (code === "storage/retry-limit-exceeded" && !retriedLookup) {
                retriedLookup = true;
                continue;
            }
            throw error;
        }
    }
}
