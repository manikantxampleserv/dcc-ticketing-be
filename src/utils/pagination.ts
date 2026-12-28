interface PaginationParams {
  model: any;
  filters?: any;
  page?: number;
  limit?: number;
  select?: any;
  include?: any;
  orderBy?: any;
}
export async function paginate<T>({
  model,
  filters = {},
  page = 1,
  limit = 10,
  select,
  include,
  orderBy = { id: "desc" },
}: PaginationParams): Promise<{
  data: T[];
  pagination: {
    current_page: number;
    total_pages: number;
    total_count: number;
    has_next: boolean;
    has_previous: boolean;
  };
}> {
  const safePage = Math.max(1, Number.isFinite(Number(page)) ? Math.trunc(Number(page)) : 1);
  const safeLimit = Math.min(
    200,
    Math.max(1, Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 10),
  );
  const skip = (safePage - 1) * safeLimit;

  const total_count = await model.count({ where: filters });

  const data = await model.findMany({
    where: filters,
    skip,
    take: safeLimit,
    select,
    include,
    orderBy,
  });

  return {
    data,
    pagination: {
      current_page: safePage,
      total_pages: Math.ceil(total_count / safeLimit),
      total_count,
      has_next: safePage * safeLimit < total_count,
      has_previous: safePage > 1,
    },
  };
}
