import { createRoot } from "react-dom/client";
import { KoraWarningIcon } from "@src/icons";

/** 全局错误提示：请求层统一调用，避免异常冒泡到页面。 */

const DURATION = 3000;

/** 提示队列容器，首条提示出现时创建，队列清空后销毁。 */
let queue: HTMLDivElement | null = null;

function ensureQueue(): HTMLDivElement {
	if (!queue) {
		queue = document.createElement("div");
		queue.className =
			"pointer-events-none fixed inset-x-0 top-4 z-[10000] flex flex-col items-center gap-2 px-4";
		document.body.append(queue);
	}
	return queue;
}

export function toastError(message: string): void {
	const host = document.createElement("div");
	ensureQueue().append(host);
	const root = createRoot(host);

	root.render(
		<div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-lg border border-c11/40 bg-c13 px-4 py-2.5 text-sm text-c07 shadow-popover">
			<KoraWarningIcon className="size-4 shrink-0 text-c11" />
			<span className="min-w-0 break-words">{message}</span>
		</div>,
	);

	window.setTimeout(() => {
		root.unmount();
		host.remove();
		if (queue && queue.childElementCount === 0) {
			queue.remove();
			queue = null;
		}
	}, DURATION);
}
