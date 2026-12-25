import type { ReactElement } from "react";
import { KoraArrowIcon } from "@src/icons";
import { cx } from "@src/utils/cx";
import { Button } from "./button";

type PaginationItem = number | "ellipsis";

/** 总页数不超过该值时全部显示，超过后两侧用省略号折叠。 */
const MAX_WITHOUT_ELLIPSIS = 7;

/** 生成页码序列：始终保留首尾页，中间以当前页为中心展示三个页码。 */
export function buildPaginationItems(page: number, totalPages: number): PaginationItem[] {
	const total = Math.max(1, totalPages);
	const current = Math.min(Math.max(1, page), total);
	if (total <= MAX_WITHOUT_ELLIPSIS) {
		return Array.from({ length: total }, (_, index) => index + 1);
	}
	if (current <= 4) return [1, 2, 3, 4, 5, "ellipsis", total];
	if (current >= total - 3) return [1, "ellipsis", total - 4, total - 3, total - 2, total - 1, total];
	return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", total];
}

interface PaginationProps {
	/** 当前页（从 1 开始） */
	page: number;
	/** 总页数 */
	totalPages: number;
	onChange: (page: number) => void;
	className?: string;
}

/** 分页器：上一页 / 页码（含省略号）/ 下一页，样式与项目按钮、选中态保持一致。 */
export function Pagination({ page, totalPages, onChange, className }: PaginationProps): ReactElement {
	const total = Math.max(1, totalPages);
	const current = Math.min(Math.max(1, page), total);
	const items = buildPaginationItems(current, total);

	return (
		<nav aria-label="分页" className={cx("flex items-center gap-1", className)}>
			<Button
				size="sm"
				variant="secondary"
				disabled={current <= 1}
				onClick={() => onChange(current - 1)}
				prefix={<KoraArrowIcon className="size-3.5 rotate-180" />}
			>
				上一页
			</Button>

			<div className="flex items-center gap-1">
				{items.map((item, index) =>
					item === "ellipsis" ? (
						<span
							key={`ellipsis-${index}`}
							aria-hidden="true"
							className="inline-flex h-8 w-6 items-center justify-center text-xs text-c08 select-none"
						>
							…
						</span>
					) : (
						<button
							key={item}
							type="button"
							aria-current={item === current ? "page" : undefined}
							aria-label={`第 ${item} 页`}
							onClick={() => item !== current && onChange(item)}
							className={cx(
								"inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[13px] tabular-nums transition-colors duration-200",
								"focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none",
								item === current
									? "bg-c03 font-medium text-c01"
									: "text-c08 hover:bg-c12 hover:text-c07",
							)}
						>
							{item}
						</button>
					),
				)}
			</div>

			<Button
				size="sm"
				variant="secondary"
				disabled={current >= total}
				onClick={() => onChange(current + 1)}
			>
				下一页
				<KoraArrowIcon className="size-3.5" />
			</Button>
		</nav>
	);
}
