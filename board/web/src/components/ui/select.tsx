import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { KoraArrowIcon } from "@src/icons";
import { cx } from "@src/utils/cx";

export interface SelectOption {
	value: string;
	label: string;
}

interface SelectProps {
	options: SelectOption[];
	/** 当前选中值（受控） */
	value: string;
	/** 选中项变化回调，选中同一项时不触发 */
	onChange: (value: string) => void;
	/** 等宽字体：工作流 id 等代码感内容 */
	mono?: boolean;
	disabled?: boolean;
	id?: string;
	className?: string;
}

/** 触发器：与 TextInput 同一套输入控件规范（边框、聚焦态、高度），右侧留给箭头 */
const triggerCls = cx(
	"flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-c06 bg-c05 px-2.5",
	"text-sm text-c07 transition-colors duration-200",
	"hover:border-c01/50",
	"focus-visible:border-c01 focus-visible:ring-2 focus-visible:ring-c01/25 focus-visible:outline-none",
	"disabled:cursor-not-allowed disabled:opacity-50",
);

/** 浮层与选项行尺寸：与下方常量保持一致（用于估算展开方向） */
const LIST_GAP = 6;
const LIST_MAX_HEIGHT = 240;
const LIST_PADDING = 6;
const ROW_HEIGHT = 36;
const ROW_GAP = 2;

const estimateListHeight = (count: number): number =>
	Math.min(count * ROW_HEIGHT + Math.max(count - 1, 0) * ROW_GAP, LIST_MAX_HEIGHT) + LIST_PADDING * 2;

type ListPosition = { left: number; width: number; top?: number; bottom?: number };

/** 下拉选择：自绘浮层替代原生 select；支持键盘上下选择、Esc 收起与外部点击关闭。 */
export function Select({ options, value, onChange, mono = false, disabled = false, id, className }: SelectProps): ReactElement {
	const triggerRef = useRef<HTMLButtonElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const listId = useId();
	const [open, setOpen] = useState(false);
	const [activeIndex, setActiveIndex] = useState(-1);
	const [position, setPosition] = useState<ListPosition | null>(null);

	const selectedIndex = options.findIndex((option) => option.value === value);
	const selectedLabel = options[selectedIndex]?.label ?? "";

	/** 按触发器位置计算浮层坐标：下方放不下且上方更宽裕时向上展开 */
	const measure = (count: number): ListPosition | null => {
		const el = triggerRef.current;
		if (!el) return null;
		const rect = el.getBoundingClientRect();
		const left = Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8));
		const spaceBelow = window.innerHeight - rect.bottom - LIST_GAP;
		const openUp = spaceBelow < estimateListHeight(count) && rect.top > spaceBelow;
		return openUp
			? { left, width: rect.width, bottom: window.innerHeight - rect.top + LIST_GAP }
			: { left, width: rect.width, top: rect.bottom + LIST_GAP };
	};

	const openList = (): void => {
		if (options.length === 0) return;
		setPosition(measure(options.length));
		setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
		setOpen(true);
	};

	const closeList = (): void => {
		setOpen(false);
		setActiveIndex(-1);
	};

	const commit = (option: SelectOption): void => {
		closeList();
		if (option.value !== value) onChange(option.value);
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
		if (disabled) return;
		switch (event.key) {
			case "ArrowDown":
				event.preventDefault();
				if (open) setActiveIndex((index) => (index + 1) % options.length);
				else openList();
				break;
			case "ArrowUp":
				event.preventDefault();
				if (open) setActiveIndex((index) => (index - 1 + options.length) % options.length);
				else openList();
				break;
			case "Home":
				if (open) {
					event.preventDefault();
					setActiveIndex(0);
				}
				break;
			case "End":
				if (open) {
					event.preventDefault();
					setActiveIndex(options.length - 1);
				}
				break;
			case "Enter":
			case " ":
				// 拦截按钮默认的 click，避免与自定义展开/选中重复触发
				event.preventDefault();
				if (!open) openList();
				else if (activeIndex >= 0) {
					const option = options[activeIndex];
					if (option) commit(option);
				}
				break;
			case "Escape":
				if (open) {
					event.preventDefault();
					// 阻止冒泡到 Modal 的 Esc 关闭逻辑：只收起列表，不关闭弹窗
					event.stopPropagation();
					closeList();
				}
				break;
			case "Tab":
				if (open) closeList();
				break;
		}
	};

	// 外部按下收起；触发器自身由 onClick 切换
	useEffect(() => {
		if (!open) return;
		const handlePointerDown = (event: PointerEvent): void => {
			const target = event.target as Node;
			if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) return;
			setOpen(false);
			setActiveIndex(-1);
		};
		document.addEventListener("pointerdown", handlePointerDown);
		return () => document.removeEventListener("pointerdown", handlePointerDown);
	}, [open]);

	// 滚动或窗口尺寸变化时跟随触发器重新定位
	useEffect(() => {
		if (!open) return;
		const update = (): void => setPosition(measure(options.length));
		window.addEventListener("resize", update);
		window.addEventListener("scroll", update, true);
		return () => {
			window.removeEventListener("resize", update);
			window.removeEventListener("scroll", update, true);
		};
	}, [open, options.length]);

	// 键盘高亮项滚入可视区
	useEffect(() => {
		if (!open || activeIndex < 0) return;
		listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
	}, [open, activeIndex]);

	return (
		<>
			<button
				ref={triggerRef}
				id={id}
				type="button"
				role="combobox"
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? listId : undefined}
				aria-activedescendant={open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
				aria-label={selectedLabel || undefined}
				disabled={disabled}
				onClick={() => (open ? closeList() : openList())}
				onKeyDown={handleKeyDown}
				className={cx(triggerCls, mono && "font-mono", className)}
			>
				<span className="truncate">{selectedLabel}</span>
				<KoraArrowIcon
					className={cx(
						"size-4 shrink-0 text-c08 transition-transform duration-200",
						open ? "-rotate-90" : "rotate-90",
					)}
				/>
			</button>

			{open &&
				position &&
				createPortal(
					<div
						ref={listRef}
						id={listId}
						role="listbox"
						aria-labelledby={id}
						style={position}
						className="animate-tooltip-enter fixed z-[60] space-y-0.5 overflow-y-auto overscroll-contain rounded-lg border border-c06/60 bg-c13 p-1.5 shadow-popover"
					>
						{options.map((option, index) => {
							const selected = option.value === value;
							return (
								<div
									key={option.value}
									id={`${listId}-option-${index}`}
									data-index={index}
									role="option"
									aria-selected={selected}
									onClick={() => commit(option)}
									onMouseEnter={() => setActiveIndex(index)}
									className={cx(
										"flex h-9 w-full cursor-pointer items-center rounded-md px-2.5 text-sm transition-colors duration-200",
										mono && "font-mono",
										selected
											? "bg-c03 font-medium text-c01"
											: index === activeIndex
												? "bg-c12 text-c07"
												: "text-c07",
									)}
								>
									<span className="truncate">{option.label}</span>
								</div>
							);
						})}
					</div>,
					document.body,
				)}
		</>
	);
}
