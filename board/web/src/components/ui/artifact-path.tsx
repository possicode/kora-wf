import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { CopyButton } from "./copy-button";

interface Props {
	/** 产物名（主信息，常驻展示） */
	name: string;
	/** 完整路径；仅在悬停 / 聚焦时浮出，缺省表示没有产物 */
	path?: string;
	/** 无路径时的替代说明，如「未产出」 */
	note?: string;
	/** 名称与复制按钮之间的附加信息（类型、必需等） */
	children?: ReactNode;
}

interface TooltipPosition {
	left: number;
	top: number;
	width: number;
	placement: "top" | "bottom";
}

/** 浮层高度预估值：上方空间不足时改挂到下方，避免贴边被裁 */
const FLIP_THRESHOLD = 120;
const GAP = 8;
/** 浮层宽度：比行宽更宽，让路径尽量在目录分隔符处折行 */
const TOOLTIP_WIDTH = 380;
const VIEWPORT_MARGIN = 12;

/** 在每个目录分隔符后插入换行点，长路径优先在层级边界折行而不是词内断开。 */
function breakPath(path: string): ReactNode[] {
	return path.split("/").flatMap((segment, index) =>
		index === 0 ? [segment] : ["/", <wbr key={index} />, segment],
	);
}

/**
 * 产物行：默认只展示名称，完整路径收进悬停浮层，复制按钮常驻。
 * 浮层用 fixed 定位在触发行的上方或下方，避免被面板滚动容器裁切。
 */
export function ArtifactPath({ name, path, note, children }: Props): ReactElement {
	const triggerRef = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState<TooltipPosition | null>(null);

	const hide = useCallback(() => setPosition(null), []);

	const show = useCallback(() => {
		const rect = triggerRef.current?.getBoundingClientRect();
		if (!rect) return;
		const placement = rect.top > FLIP_THRESHOLD ? "top" : "bottom";
		// 以行左边缘为基准，右侧贴边时向左收，保证浮层不出视口
		const width = Math.min(TOOLTIP_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);
		const left = Math.max(
			VIEWPORT_MARGIN,
			Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN),
		);
		setPosition({
			left,
			top: placement === "top" ? rect.top - GAP : rect.bottom + GAP,
			width,
			placement,
		});
	}, []);

	// 滚动 / 缩放后坐标失效，直接收起
	useEffect(() => {
		if (!position) return;
		window.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		return () => {
			window.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
		};
	}, [position, hide]);

	return (
		<div
			ref={triggerRef}
			className="flex items-center gap-1.5"
			onMouseEnter={show}
			onMouseLeave={hide}
			onFocus={show}
			onBlur={hide}
		>
			<span className="min-w-0 flex-1 truncate font-mono text-[13px] text-c07">{name}</span>
			{children}
			{path ? <CopyButton text={path} /> : note && <span className="shrink-0 text-[11px] text-c08">{note}</span>}

			{position && path && (
				<div
					role="tooltip"
					style={{
						left: position.left,
						top: position.top,
						width: position.width,
						transform: position.placement === "top" ? "translateY(-100%)" : undefined,
					}}
					className="animate-tooltip-enter pointer-events-none fixed z-50 rounded-lg bg-c13 px-2.5 py-2 shadow-popover ring-1 ring-c06"
				>
					<div className="mb-1 text-[10px] font-medium tracking-wide text-c08">完整路径</div>
					<div className="font-mono text-[11px] leading-relaxed wrap-anywhere text-c07">{breakPath(path)}</div>
				</div>
			)}
		</div>
	);
}
