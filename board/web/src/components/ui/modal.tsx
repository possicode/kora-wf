import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { KoraCloseIcon } from "@src/icons";
import { IconButton } from "./icon-button";

interface Props {
	title: string;
	onClose: () => void;
	children: ReactNode;
}

/**
 * 弹窗外壳：遮罩点击与 Esc 关闭（行为与旧版一致）。
 * 遮罩与面板为兄弟节点，点击面板不冒泡；浮层表面 c13 + popover 阴影与遮罩拉开层次，不叠描边。
 * 通过 portal 挂到 body，脱离页面里的滚动容器：否则固定定位的弹窗仍在滚动容器内，
 * 滚轮落在遮罩上时会沿祖先链把背后的列表滚走。
 */
export function Modal({ title, onClose, children }: Props): ReactElement {
	const panelRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		// 打开后聚焦面板，让 Esc 键盘操作立即生效
		panelRef.current?.focus();
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	return createPortal(
		<div className="fixed inset-0 z-50 flex items-center justify-center p-6">
			<div className="animate-dialog-mask-enter absolute inset-0 bg-black/40" onClick={onClose} />
			<div
				ref={panelRef}
				tabIndex={-1}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				className="animate-dialog-panel-enter relative flex max-h-full w-full max-w-lg flex-col rounded-xl bg-c13 shadow-popover outline-none"
			>
				<header className="flex items-center justify-between gap-4 px-6 pt-5">
					<h2 className="text-base font-semibold text-c07">{title}</h2>
					<IconButton label="关闭" onClick={onClose}>
						<KoraCloseIcon className="size-4" />
					</IconButton>
				</header>
				<div className="overflow-y-auto px-6 pt-4 pb-6 text-sm text-c07">{children}</div>
			</div>
		</div>,
		document.body,
	);
}
