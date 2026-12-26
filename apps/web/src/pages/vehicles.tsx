import { ArrowLeft, ArrowRight, ChevronRight, SearchX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchField,
  SkeletonRows,
  StatusBadge,
} from "../components/ui";
import { useCursorPagination } from "../hooks/use-cursor-pagination";
import { api } from "../lib/api";
import type { VehicleListPayload, VehicleRecord } from "../types";

const PAGE_SIZES = [15, 25, 50] as const;
const DEFAULT_PAGE_SIZE = 15;

function vehiclesPath(
  search: string,
  limit: number,
  cursor: string,
): string {
  return `/vehicles?search=${encodeURIComponent(search)}&limit=${limit}${cursor === "" ? "" : `&cursor=${encodeURIComponent(cursor)}`}`;
}

export default function VehiclesPage() {
  const [search, setSearch] = useState("");
  const pagination = useCursorPagination(DEFAULT_PAGE_SIZE);
  const {
    cursor,
    goNext: pageNext,
    goPrevious: pagePrevious,
    hasNext,
    limit,
    page,
    resetPagination,
    setPageInfo,
  } = pagination;
  const [vehicles, setVehicles] = useState<
    readonly VehicleRecord[] | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [paging, setPaging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    if (cursor === "") {
      setLoading(true);
      setError(null);
    } else {
      setPaging(true);
    }
    void api<VehicleListPayload>(vehiclesPath(search, limit, cursor))
      .then((body) => {
        if (!active) return;
        setVehicles(body.vehicles);
        setPageInfo(body.pagination.hasNext, body.pagination.nextCursor);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(
          reason instanceof Error
            ? reason.message
            : "The vehicle list could not be loaded.",
        );
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setPaging(false);
      });
    return () => {
      active = false;
    };
  }, [cursor, limit, revision, search, setPageInfo]);

  const goNext = useCallback(() => {
    if (paging) return;
    pageNext();
  }, [pageNext, paging]);

  const goPrevious = useCallback(() => {
    if (paging) return;
    pagePrevious();
  }, [pagePrevious, paging]);

  return (
    <>
      <PageHeader eyebrow="Directory" title="Vehicles" />
      <Card>
        <div className="toolbar">
          <SearchField
            onChange={(event) => {
              setSearch(event.target.value);
              resetPagination();
            }}
            placeholder="Search registration number…"
            value={search}
          />
        </div>
        {loading ? (
          <SkeletonRows />
        ) : error !== null ? (
          <ErrorState message={error} onRetry={reload} />
        ) : (vehicles?.length ?? 0) === 0 ? (
          <EmptyState
            icon={SearchX}
            message="Vehicle registrations are normalized before search."
            title="No vehicles found"
          />
        ) : (
          <>
            <div aria-busy={paging} className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Registration</th>
                    <th>Owner</th>
                    <th>Type</th>
                    <th>Vehicle</th>
                    <th>Status</th>
                    <th>
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {vehicles?.map((vehicle) => (
                    <tr key={vehicle.id}>
                      <td>
                        <strong className="identifier">
                          {vehicle.registration_number}
                        </strong>
                      </td>
                      <td>{vehicle.customer_name}</td>
                      <td>{vehicle.vehicle_type_name}</td>
                      <td>
                        {[vehicle.make, vehicle.model]
                          .filter(Boolean)
                          .join(" ") || "—"}
                      </td>
                      <td>
                        <StatusBadge value={vehicle.status} />
                      </td>
                      <td>
                        <Link
                          aria-label={`Open ${vehicle.registration_number}`}
                          className="row-link"
                          to={`/vehicles/${vehicle.id}`}
                        >
                          <ChevronRight />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination-footer">
              <p className="pagination-summary">
                Showing {vehicles?.length ?? 0} vehicles
              </p>
              <label className="pagination-page-size">
                <span>Rows per page</span>
                <select
                  aria-label="Rows per page"
                  onChange={(event) =>
                    resetPagination(Number(event.target.value))
                  }
                  value={limit}
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <nav aria-label="Vehicle pages" className="pagination-controls">
                <Button
                  disabled={page === 1 || paging}
                  onClick={goPrevious}
                  tone="secondary"
                  type="button"
                >
                  <ArrowLeft size={15} /> Previous
                </Button>
                <span aria-live="polite" className="pagination-page">
                  Page {page}
                </span>
                <Button
                  disabled={!hasNext || paging}
                  onClick={goNext}
                  tone="secondary"
                  type="button"
                >
                  Next <ArrowRight size={15} />
                </Button>
              </nav>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
