import { createHash, randomUUID } from 'node:crypto';
import vscode from 'vscode';
import { DEFAULT_THREAD_ID } from '../consts';
import { getThreadId } from './context';

const MAX_SESSION_ID_LENGTH = 256;
const MAX_TRACKED_SESSIONS = 200;

const sessionsByConversation = new Map<string, string>();

/**
 * Resolve the CommandCode-Session-Id for a request. The host-provided thread ID
 * is preferred; otherwise a random UUID is created per conversation and reused
 * for every subsequent turn in that conversation.
 */
export function resolveSessionId(
	options: vscode.ProvideLanguageModelChatResponseOptions,
	messages: readonly vscode.LanguageModelChatRequestMessage[],
): string {
	const threadId = getThreadId(options);
	if (threadId !== DEFAULT_THREAD_ID) {
		const sanitized = sanitizeSessionId(threadId);
		if (sanitized) {
			return sanitized;
		}
	}

	const fingerprint = conversationFingerprint(messages);
	if (!fingerprint) {
		return randomUUID();
	}

	const existing = sessionsByConversation.get(fingerprint);
	if (existing) {
		return existing;
	}

	const sessionId = randomUUID();
	sessionsByConversation.set(fingerprint, sessionId);
	if (sessionsByConversation.size > MAX_TRACKED_SESSIONS) {
		const oldest = sessionsByConversation.keys().next().value;
		if (oldest !== undefined) {
			sessionsByConversation.delete(oldest);
		}
	}
	return sessionId;
}

function sanitizeSessionId(value: string): string | undefined {
	const cleaned = value.replace(/[^\x20-\x7E]/gu, '').trim().slice(0, MAX_SESSION_ID_LENGTH);
	return cleaned || undefined;
}

/**
 * The first user message stays identical on every turn of a conversation, so
 * its hash is a stable key while the host provides no thread ID.
 */
function conversationFingerprint(
	messages: readonly vscode.LanguageModelChatRequestMessage[],
): string | undefined {
	const firstUser = messages.find(
		(message) => message.role === vscode.LanguageModelChatMessageRole.User,
	);
	if (!firstUser) {
		return undefined;
	}

	const textParts: string[] = [];
	let binaryBytes = 0;
	for (const part of firstUser.content) {
		if (part instanceof vscode.LanguageModelTextPart) {
			textParts.push(part.value);
		} else if (part instanceof vscode.LanguageModelDataPart) {
			binaryBytes += part.data?.byteLength ?? 0;
		}
	}

	const text = textParts.join('');
	if (text) {
		return createHash('sha256').update(text).digest('hex');
	}
	return binaryBytes > 0 ? `data:${binaryBytes}` : undefined;
}
