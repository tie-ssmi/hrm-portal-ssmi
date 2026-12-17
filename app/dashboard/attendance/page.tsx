"use client";

// ** core
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// ** assets / icons
import {
  MapPin,
  LogIn,
  LogOut,
  Clock,
  CheckCircle,
  AlertTriangle,
  Navigation,
  Shield,
  ShieldX,
  MapPinOff,
} from "lucide-react";

// ** shared components
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CameraCapture } from "@/components/camera-capture";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OTCheckInPanel } from "@/components/attendance/ot-check-in-panel";
import { formatDateLao, formatDayDateLao } from "@/components/laoDate";

// ** third party
import { toast } from "sonner";
import { addDays, format, startOfWeek } from "date-fns";

// ** config / utils / types / hooks
import { useAuth } from "@/lib/auth-context";
import { useHRM } from "@/lib/hrm-context";
import {
  useAttendanceHistory,
  useTodayAttendance,
  useCheckIn,
  useCheckOut,
  useTodayLeaveStatus,
  useTodayTrip,
  useTodaySpecialPolicy,
  useTodayOffsiteRequest,
} from "@/lib/use-attendance-queries";
import {
  NO_OFFSITE_REQUEST_CODE,
  NO_OFFSITE_REQUEST_MESSAGE,
} from "@/lib/offsite-today";
import { useOfficialHolidays } from "@/lib/use-official-holidays-query";
import { useAttendanceTimes } from "@/lib/use-admin-settings-query";
import { useTodayOTRequest } from "@/lib/use-attendance-ot-queries";
import { useMyForms } from "@/lib/use-form-queries";
import type { MyFormSummary } from "@/services/forms";
import { appliesToLocation } from "@/services/officialHolidays";
import { getVientianeIsoDate, getVientianeHourMinute } from "@/lib/server-time";
import {
  DEFAULT_ATTENDANCE_TIMES,
  isInCustomChoiceWindow,
  minutesToHhmm,
  resolveCheckOutCutoff,
  type CheckInBaseCase,
  type PolicyChoice,
  type ResolvedPolicy,
} from "@/lib/special-policy";
import type { AttendanceRecord } from "@/lib/types";

type LocationState = {
  lat: number;
  lng: number;
  accuracy: number;
  error?: string;
};

// Turns a "YYYY-MM-DD" Vientiane calendar date into a local Date at local
// midnight for that same day, so date-fns / getDay() (which read local time)
// land on the correct day regardless of the viewer's own timezone offset.
function isoDateToLocalDate(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

// --- Sub-components ---

// Isolated — 1s interval only re-renders this widget, not the whole page
const LiveClock = memo(function LiveClock() {
  const [time, setTime] = useState<Date | null>(null);

  useEffect(() => {
    setTime(new Date());
    const id = window.setInterval(() => setTime(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <Card className="bg-primary text-primary-foreground mb-2 py-2">
      <CardContent className="pt-2">
        <div className="text-center">
          <p className="text-sm opacity-80">ເວລາປັດຈຸບັນ</p>
          <p className="mt-1 text-4xl font-bold">
            {time ? format(time, "HH:mm:ss") : "--:--:--"}
          </p>
          <p className="mt-2 text-sm opacity-80">
            {time ? formatDayDateLao(time) : ""}
          </p>
        </div>
      </CardContent>
    </Card>
  );
});

// GPS accuracy (meters) worse than this shows a plain-language warning —
// below it, the raw number isn't shown at all (meaningless to non-technical users).
const GPS_ACCURACY_WARNING_METERS = 100;

// Allowed distance from the work location's coordinates for check-in/check-out.
// Mirrors OFFICE_RADIUS_METERS in functions/src/index.ts, which is the value
// actually enforced — the client copy only gates the button and the progress
// bar, so the two must move together.
const OFFICE_RADIUS_METERS = 125;

const SOUND_FILES = {
  checkIn: "/mp3/check_in.mp3",
  checkOut: "/mp3/check_out.mp3",
  outOfOffice: "/mp3/out_of_office.mp3",
  noGps: "/mp3/can_not_get_GPS.mp3",
  noOffsiteRequest: "/mp3/you_have_no_name.mp3",
} as const;
type SoundKey = keyof typeof SOUND_FILES;

const LocationCard = memo(function LocationCard({
  location,
  isLoadingLocation,
  isWithinOffice,
  geoFenceStatus,
  officeDistance,
  onRefresh,
}: {
  location: LocationState | null;
  isLoadingLocation: boolean;
  isWithinOffice: boolean;
  geoFenceStatus: string;
  officeDistance: number | null;
  onRefresh: () => void;
}) {
  const hasPoorAccuracy =
    !!location &&
    !location.error &&
    location.accuracy > GPS_ACCURACY_WARNING_METERS;

  // Normal case (inside office, GPS accuracy fine) → badge alone is enough.
  // Only surface the technical breakdown when there's something to explain.
  const showDetails =
    geoFenceStatus === "loading" ||
    geoFenceStatus === "no_coordinates" ||
    geoFenceStatus === "not_found" ||
    !isWithinOffice ||
    hasPoorAccuracy;

  return (
    <Card className="mb-2">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <MapPin className="h-4 w-4" />
          ສະຖານທີ່ຂອງທ່ານ
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={isLoadingLocation}
          >
            {isLoadingLocation ? (
              <Spinner className="mr-2" />
            ) : (
              <Navigation className="mr-2 h-4 w-4" />
            )}
            ດຶງຂໍ້ມູນຕຳແໜ່ງໃໝ່
          </Button>

          {location && !location.error && (
            <Badge
              variant={isWithinOffice ? "default" : "destructive"}
              className="flex items-center gap-1"
            >
              {isWithinOffice ? (
                <>
                  <Shield className="h-3 w-3" /> ຢູ່ໃນພື້ນທີ່ຫ້ອງການ
                </>
              ) : (
                <>
                  <ShieldX className="h-3 w-3" /> ຢູ່ນອກພື້ນທີ່ຫ້ອງການ
                </>
              )}
            </Badge>
          )}
        </div>

        {location && !location.error && showDetails && (
          <div className="mt-3 space-y-2">
            {geoFenceStatus === "loading" && (
              <p className="text-muted-foreground text-xs">
                ກຳລັງໂຫຼດຂໍ້ມູນສະຖານທີ່ຫ້ອງການ...
              </p>
            )}
            {geoFenceStatus === "no_coordinates" && (
              <p className="text-xs text-amber-600">
                ຫ້ອງການຍັງບໍ່ໄດ້ຕັ້ງຄ່າພິກັດ GPS — ການກວດສອບໄລຍະຖືກຂ້າມ
              </p>
            )}
            {geoFenceStatus === "not_found" && (
              <p className="text-destructive text-xs">
                ບໍ່ພົບຂໍ້ມູນສະຖານທີ່ຫ້ອງການ
              </p>
            )}
            {geoFenceStatus === "found" && officeDistance !== null && (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">ໄກຈາກຫ້ອງການ</span>
                  <span
                    className={`font-semibold tabular-nums ${officeDistance > OFFICE_RADIUS_METERS ? "text-destructive" : "text-emerald-600"}`}
                  >
                    {officeDistance} / {OFFICE_RADIUS_METERS} ແມັດ
                  </span>
                </div>
                <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${officeDistance > OFFICE_RADIUS_METERS ? "bg-destructive" : "bg-emerald-500"}`}
                    style={{
                      width: `${Math.max(Math.min((officeDistance / OFFICE_RADIUS_METERS) * 100, 100), 4)}%`,
                    }}
                  />
                </div>
              </>
            )}
            {hasPoorAccuracy && (
              <p className="text-xs text-amber-600">
                ສັນຍານ GPS ບໍ່ແມ່ນຍຳ ({Math.round(location.accuracy)} ແມັດ) —
                ລອງອອກໄປບ່ອນໂລ່ງແຈ້ງ ຫຼື ດຶງຂໍ້ມູນຕຳແໜ່ງໃໝ່
              </p>
            )}
          </div>
        )}

        {location?.error && (
          <p className="text-destructive mt-2 text-xs">{location.error}</p>
        )}
      </CardContent>
    </Card>
  );
});

const DailySummaryCard = memo(function DailySummaryCard({
  todayAttendance,
  isLoadingHistory,
  isOffsite,
  onIsOffsiteChange,
}: {
  todayAttendance: AttendanceRecord | undefined | null;
  isLoadingHistory: boolean;
  isOffsite: boolean;
  onIsOffsiteChange: (v: boolean) => void;
}) {
  return (
    <Card className="mb-2">
      <CardHeader>
        <CardTitle className="text-base">ສະຫຼຸບປະຈຳວັນ</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-muted/50 rounded-lg p-4 text-center">
            <p className="text-muted-foreground mb-1 text-xs">ເຂົ້າວຽກ</p>
            {isLoadingHistory ? (
              <Skeleton className="mx-auto mt-1 h-7 w-16" />
            ) : (
              <p className="text-foreground text-xl font-bold">
                {todayAttendance?.checkIn || "--:--"}
              </p>
            )}
          </div>
          <div className="bg-muted/50 rounded-lg p-4 text-center">
            <p className="text-muted-foreground mb-1 text-xs">ອອກວຽກ</p>
            {isLoadingHistory ? (
              <Skeleton className="mx-auto mt-1 h-7 w-16" />
            ) : (
              <p className="text-foreground text-xl font-bold">
                {todayAttendance?.checkOut || "--:--"}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-center">
          {isLoadingHistory ? (
            <Skeleton className="h-8 w-36 rounded-full" />
          ) : (
            <Badge
              variant={
                todayAttendance?.status === "present"
                  ? "default"
                  : todayAttendance?.status === "late"
                    ? "secondary"
                    : todayAttendance?.status === "not_check_in"
                      ? "destructive"
                      : "outline"
              }
              className="px-4 py-1 text-sm"
            >
              {todayAttendance?.checkOut ? (
                <>
                  <CheckCircle className="mr-2 h-4 w-4" /> ກັບແລ້ວ
                </>
              ) : todayAttendance?.status === "not_check_in" ? (
                <>
                  <AlertTriangle className="mr-2 h-4 w-4" /> ລືມກົດເຂົ້າວຽກ
                </>
              ) : todayAttendance?.checkIn ? (
                <>
                  <Clock className="mr-2 h-4 w-4" />{" "}
                  {todayAttendance.status === "late"
                    ? "ເຂົ້າວຽກ (ຊ້າ)"
                    : "ເຂົ້າວຽກ"}
                </>
              ) : (
                <>
                  <AlertTriangle className="mr-2 h-4 w-4" /> ຍັງບໍ່ເຂົ້າວຽກ
                </>
              )}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2 rounded-lg border px-3 py-2.5">
          <Checkbox
            id="offsite-mode"
            checked={isOffsite}
            onCheckedChange={(v) => onIsOffsiteChange(v === true)}
          />
          <Label
            htmlFor="offsite-mode"
            className="flex cursor-pointer items-center gap-1.5 text-sm select-none"
          >
            <MapPinOff className="text-muted-foreground h-3.5 w-3.5" />
            ອອກວຽກນອກ
          </Label>
          {isOffsite && (
            <span className="ml-auto text-[10px] font-medium text-amber-600">
              ບໍ່ກວດໄລຍະ · ຕ້ອງຖ່າຍຮູບ
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
});

const WeeklyHistoryCard = memo(function WeeklyHistoryCard({
  weeklyHistory,
  isLoadingHistory,
  onSelectOffsiteDetail,
}: {
  weeklyHistory: AttendanceRecord[];
  isLoadingHistory: boolean;
  onSelectOffsiteDetail: (record: AttendanceRecord) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">ສະຫຼຸບປະຈຳອາທິດ</CardTitle>
        <CardDescription>ບັນທຶກ ການມາວຽກໃນອາທິດນີ້</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoadingHistory ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="bg-muted/50 flex items-center justify-between rounded-lg p-3"
              >
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-24" />
                </div>
                <Skeleton className="h-6 w-14 rounded-full" />
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {weeklyHistory.map((record) => (
              <div
                key={record.id}
                className={[
                  "bg-muted/50 flex items-center justify-between rounded-lg p-3",
                  record.isOffsite
                    ? "hover:bg-muted/80 cursor-pointer transition-colors"
                    : "",
                ].join(" ")}
                onClick={() =>
                  record.isOffsite && onSelectOffsiteDetail(record)
                }
              >
                <div>
                  <p className="text-sm font-medium">
                    {formatDateLao(new Date(`${record.date}T00:00:00`))}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {record.checkIn || "--:--"} - {record.checkOut || "--:--"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1">
                  {record.earlyCheckOut ? (
                    <Badge
                      variant="outline"
                      className="border-amber-500/40 text-amber-600 dark:text-amber-500"
                      title={record.earlyCheckOutReason}
                    >
                      ອອກໄວ
                    </Badge>
                  ) : null}
                  <Badge
                    variant={
                      record.status === "present"
                        ? "default"
                        : record.status === "late"
                          ? "secondary"
                          : record.status === "leave"
                            ? "outline"
                            : record.status === "trip"
                              ? "outline"
                              : "destructive"
                    }
                  >
                    {record.isOffsite && record.status === "present"
                      ? "ອອກວຽກນອກ"
                      : record.isOffsite && record.status === "late"
                        ? "ອອກວຽກນອກ (ຊ້າ)"
                        : record.status === "present"
                          ? "ມາວຽກ"
                          : record.status === "late"
                            ? "ມາວຽກ (ຊ້າ)"
                            : record.status === "leave"
                              ? "ພັກ"
                              : record.status === "trip"
                                ? "ທັດສະນະ"
                                : "ບໍ່ມາວຽກ"}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
});

const OffsiteDetailDialog = memo(function OffsiteDetailDialog({
  detail,
  onClose,
}: {
  detail: AttendanceRecord | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={!!detail}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>ລາຍລະອຽດອອກວຽກນອກ</DialogTitle>
        </DialogHeader>
        {detail && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                ເຂົ້າວຽກ
              </p>
              <p className="text-sm font-semibold">
                {detail.checkIn || "--:--"}
              </p>
              {detail.checkInImageURL ? (
                <img
                  src={detail.checkInImageURL}
                  alt="ຮູບເຂົ້າວຽກ"
                  className="bg-muted max-h-48 w-full rounded-lg object-cover"
                />
              ) : (
                <div className="bg-muted text-muted-foreground flex h-24 items-center justify-center rounded-lg text-xs">
                  ບໍ່ມີຮູບ
                </div>
              )}
            </div>

            <div className="border-t" />

            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                ອອກວຽກ
              </p>
              <p className="text-sm font-semibold">
                {detail.checkOut || "--:--"}
              </p>
              {detail.checkOutImageURL ? (
                <img
                  src={detail.checkOutImageURL}
                  alt="ຮູບອອກວຽກ"
                  className="bg-muted max-h-48 w-full rounded-lg object-cover"
                />
              ) : (
                <div className="bg-muted text-muted-foreground flex h-24 items-center justify-center rounded-lg text-xs">
                  ບໍ່ມີຮູບ
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
});

// details.code ຈາກ recordCheckOut ເມື່ອຍັງບໍ່ຕອບແບບສອບຖາມບັງຄັບຕອບ (functions/src/index.ts)
const MANDATORY_FORM_REQUIRED_CODE = "mandatory-form-required";

// ISO → "YYYY-MM-DD" ຕາມເວລາລາວ (UTC+7) — ວັນທີປິດຂອງຟອມ
function vientianeDateOf(iso: string | null): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ເຫດຜົນຂອງການອອກກ່ອນເວລາ ຖືກບັງຄັບຢູ່ server (recordCheckOut) ນຳ —
// ຢູ່ນີ້ພຽງກັນບໍ່ໃຫ້ຜູ້ໃຊ້ສົ່ງໄປແລ້ວຖືກປະຕິເສດເສຍໆ.
const EARLY_CHECKOUT_REASON_MIN_CHARS = 30;

// ເວລາເລີກວຽກມາຈາກ adminSettings/attendanceTimes (useAttendanceTimes). ແມ່ບ້ານ
// (rolePermissions.housekeeper) ເລີກບໍ່ເກີນ 16:30 — ຕ້ອງກົງກັບ
// HOUSEKEEPER_EARLY_CHECKOUT_BEFORE_MINUTES ໃນ functions/src/index.ts
const HOUSEKEEPER_CHECKOUT_CUTOFF_MINUTES = 16 * 60 + 30;

const formatCutoff = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

const EarlyCheckOutDialog = memo(function EarlyCheckOutDialog({
  open,
  isSubmitting,
  cutoffLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  isSubmitting: boolean;
  cutoffLabel: string;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const trimmedLength = reason.trim().length;
  const isValid = trimmedLength >= EARLY_CHECKOUT_REASON_MIN_CHARS;

  // Clear on close so the next early check-out does not inherit a stale reason.
  useEffect(() => {
    if (!open) setReason("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            ຢືນຢັນອອກວຽກກ່ອນເວລາ
          </DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          ຕອນນີ້ຍັງບໍ່ທັນຮອດ {cutoffLabel} ນ. ກະລຸນາປ້ອນເຫດຜົນທີ່ຕ້ອງອອກກ່ອນເວລາ.
        </p>

        <div className="space-y-1.5">
          <Label htmlFor="early-checkout-reason">
            ເຫດຜົນ <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="early-checkout-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={isSubmitting}
            rows={3}
            placeholder="ຕົວຢ່າງ: ມີນັດພົບແພດທີ່ໂຮງໝໍ ແລະ ໄດ້ແຈ້ງຫົວໜ້າພະແນກແລ້ວ"
          />
          <p
            className={
              isValid
                ? "text-muted-foreground text-xs"
                : "text-destructive text-xs"
            }
          >
            {trimmedLength}/{EARLY_CHECKOUT_REASON_MIN_CHARS} ຕົວອັກສອນ
            {isValid ? "" : " — ຍັງບໍ່ພຽງພໍ"}
          </p>
        </div>

        <div className="mt-2 flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            ຍົກເລີກ
          </Button>
          <Button
            className="flex-1"
            onClick={() => onConfirm(reason.trim())}
            disabled={isSubmitting || !isValid}
          >
            {isSubmitting ? <Spinner className="mr-2" /> : null}
            ຢືນຢັນອອກວຽກ
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
});

// ນະໂຍບາຍພິເສດແບບ custom: check-in ໃນຊ່ວງ 08:16..lateUntil ຕ້ອງເລືອກ 1 ຢ່າງສຳລັບມື້ນີ້.
// server (recordCheckIn) ກວດຊ່ວງເວລາດ້ວຍໂມງຂອງມັນເອງ ແລະ ປະຕິເສດຖ້າບໍ່ມີທາງເລືອກ.
const PolicyChoiceDialog = memo(function PolicyChoiceDialog({
  open,
  leaveFrom,
  onChoose,
  onCancel,
}: {
  open: boolean;
  leaveFrom: string;
  onChoose: (choice: PolicyChoice) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>ເລືອກນະໂຍບາຍພິເສດມື້ນີ້</DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          ມື້ນີ້ໃຊ້ໄດ້ພຽງຢ່າງດຽວ — ເລືອກແລ້ວປ່ຽນບໍ່ໄດ້.
        </p>
        <div className="mt-2 flex flex-col gap-2">
          <Button
            className="h-auto py-3 whitespace-normal"
            onClick={() => onChoose("morning")}
          >
            ໃຊ້ນະໂຍບາຍຕອນເຊົ້າ (ນັບຕົງເວລາ, ເລີກ 17:00)
          </Button>
          <Button
            variant="outline"
            className="h-auto py-3 whitespace-normal"
            onClick={() => onChoose("evening")}
          >
            ນັບມາຊ້າ (ກັບໄດ້ຕັ້ງແຕ່ {leaveFrom})
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            ຍົກເລີກ
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
});

// ຂໍ້ຄວາມ banner ນະໂຍບາຍພິເສດ, ເຊັ່ນ "ມາທັນຮອດ 09:30 · ອອກໄດ້ 15:30"
function describePolicy(policy: ResolvedPolicy): string {
  const parts: string[] = [];
  if (policy.lateUntilMin != null)
    parts.push(`ມາທັນຮອດ ${minutesToHhmm(policy.lateUntilMin)}`);
  if (policy.leaveFromMin != null)
    parts.push(`ອອກໄດ້ ${minutesToHhmm(policy.leaveFromMin)}`);
  return parts.join(policy.isCustom ? " ຫຼື " : " · ");
}

// --- Main page ---

export default function AttendancePage() {
  const { user, firebaseUser } = useAuth();
  const router = useRouter();
  const { distanceToOffice, geoFenceStatus } = useHRM();

  // Recomputed each render to detect midnight boundary (intentional — cheap string).
  // Must use Vientiane time, not the browser's local timezone, since leave/attendance
  // dates are all anchored to Asia/Vientiane regardless of the viewer's device.
  const todayIso = getVientianeIsoDate();
  const workLocationUuid =
    typeof user?.workLocation === "object" && user.workLocation !== null
      ? (user.workLocation as { uuid?: string }).uuid
      : undefined;

  const { data: todayAttendance, isLoading: isLoadingHistory } =
    useTodayAttendance(user?.uuid);
  const { data: attendanceHistory = [] } = useAttendanceHistory(user?.uuid);
  const { data: holidays = [], isLoading: isLoadingHolidays } = useOfficialHolidays();
  const { data: todayLeaveStatus = "none", isLoading: isLoadingLeaveStatus } =
    useTodayLeaveStatus(user?.uuid, todayIso);
  const { data: todayTrip = null, isLoading: isLoadingTrip } = useTodayTrip(user?.uuid, todayIso);
  const { data: specialPolicy = null, isLoading: isLoadingPolicy } =
    useTodaySpecialPolicy(user?.uuid, todayIso);
  const { data: attendanceTimes = DEFAULT_ATTENDANCE_TIMES } = useAttendanceTimes();
  // ອອກວຽກນອກ: ຕ້ອງມີຄຳຂໍ workOutside ທີ່ອະນຸມັດຄົບ ແລະ ມີຊື່ເຮົາ ສຳລັບມື້ນີ້
  const { data: todayOffsiteRequest = null, isLoading: isLoadingOffsiteRequest } =
    useTodayOffsiteRequest(user?.uuid, todayIso);
  const checkInMutation = useCheckIn();
  const checkOutMutation = useCheckOut();
  // Approved OT request covering today that lists this user as a teammate
  const { data: otRequest = null } = useTodayOTRequest(user?.uuid, todayIso);
  // ແບບສອບຖາມບັງຄັບຕອບ: ມື້ສຸດທ້າຍ ຍັງບໍ່ສົ່ງ → Check-out ບໍ່ໄດ້ (server recordCheckOut ກວດຄືກັນ)
  const { data: myForms = [], refetch: refetchMyForms } = useMyForms(firebaseUser?.uid);
  const findDueMandatoryForm = useCallback(
    (forms: MyFormSummary[]) =>
      forms.find(
        (f) =>
          f.mandatory &&
          f.status === "open" &&
          !f.submittedAt &&
          vientianeDateOf(f.closeAt) === todayIso,
      ) ?? null,
    [todayIso],
  );
  const showMandatoryFormToast = useCallback(
    (message: string, formId?: string) => {
      toast.error(message, {
        duration: 8000,
        ...(formId
          ? {
              action: {
                label: "ຕອບດຽວນີ້",
                onClick: () => router.push(`/dashboard/forms/fill?id=${formId}`),
              },
            }
          : {}),
      });
    },
    [router],
  );

  const [location, setLocation] = useState<LocationState | null>(null);
  const [isLoadingLocation, setIsLoadingLocation] = useState(false);
  const [isOffsite, setIsOffsite] = useState(false);
  const [offsiteDetail, setOffsiteDetail] = useState<AttendanceRecord | null>(
    null,
  );
  const [showEarlyCheckOutConfirm, setShowEarlyCheckOutConfirm] =
    useState(false);
  const [showPolicyChoice, setShowPolicyChoice] = useState(false);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraType, setCameraType] = useState<"checkIn" | "checkOut">(
    "checkIn",
  );
  const pendingResolveRef = useRef<((file: File | null) => void) | null>(null);

  // Guards the camera-capture / GPS-fetch window in handleAttendance, where
  // checkInMutation.isPending / checkOutMutation.isPending are still false
  // (mutateAsync hasn't been called yet) so the buttons alone don't block a
  // second tap. submittingRef blocks re-entrancy synchronously (state updates
  // are async); submittingType drives the disabled/spinner UI for whichever
  // button is actually in flight.
  const submittingRef = useRef<"checkIn" | "checkOut" | null>(null);
  const [submittingType, setSubmittingType] = useState<
    "checkIn" | "checkOut" | null
  >(null);

  // Refs keep handleAttendance stable across mutation isPending state changes
  const checkInMutRef = useRef(checkInMutation);
  checkInMutRef.current = checkInMutation;
  const checkOutMutRef = useRef(checkOutMutation);
  checkOutMutRef.current = checkOutMutation;

  // ສຽງແຈ້ງຜົນ check in/out (public/mp3)
  const soundsRef = useRef<Record<SoundKey, HTMLAudioElement> | null>(null);
  // ລໍຖ້າ unlock ແລ້ວຈຶ່ງຫຼິ້ນ — ບໍ່ດັ່ງນັ້ນ pause() ຂອງ unlock ຈະຢຸດສຽງແທ້ທີ່ຫາກໍ່ເລີ່ມ
  const unlockPromisesRef = useRef<Partial<Record<SoundKey, Promise<void>>>>({});
  useEffect(() => {
    const sounds = {} as Record<SoundKey, HTMLAudioElement>;
    for (const key of Object.keys(SOUND_FILES) as SoundKey[]) {
      sounds[key] = new Audio(SOUND_FILES[key]);
      sounds[key].preload = "auto";
    }
    soundsRef.current = sounds;
  }, []);

  // iOS Safari ອະນຸຍາດໃຫ້ຫຼິ້ນສຽງສະເພາະພາຍໃນ user gesture — ແຕ່ສຽງຜົນຫຼິ້ນຫຼັງ
  // await (ກ້ອງ/GPS/server) ດົນ. ຫຼິ້ນແບບ muted ທັນທີຕອນກົດເພື່ອ "unlock" element ໄວ້.
  const unlockSounds = useCallback((keys: SoundKey[]) => {
    for (const key of keys) {
      const audio = soundsRef.current?.[key];
      if (!audio) continue;
      audio.muted = true;
      unlockPromisesRef.current[key] = audio
        .play()
        .then(() => {
          audio.pause();
          audio.currentTime = 0;
        })
        .catch(() => {})
        .finally(() => {
          audio.muted = false;
        });
    }
  }, []);

  const playSound = useCallback(async (key: SoundKey) => {
    const audio = soundsRef.current?.[key];
    if (!audio) return;
    await unlockPromisesRef.current[key];
    audio.muted = false;
    audio.currentTime = 0;
    audio.play().catch(() => {});
  }, []);

  const captureImage = useCallback(
    (type: "checkIn" | "checkOut"): Promise<File | null> => {
      return new Promise((resolve) => {
        pendingResolveRef.current = resolve;
        setCameraType(type);
        setCameraOpen(true);
      });
    },
    [],
  );

  const handleCameraCapture = useCallback((file: File) => {
    pendingResolveRef.current?.(file);
    pendingResolveRef.current = null;
  }, []);

  const handleCameraClose = useCallback((open: boolean) => {
    setCameraOpen(open);
    if (!open) {
      pendingResolveRef.current?.(null);
      pendingResolveRef.current = null;
    }
  }, []);

  const getLocation = useCallback(async (): Promise<LocationState | null> => {
    setIsLoadingLocation(true);
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        setIsLoadingLocation(false);
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const loc: LocationState = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy,
          };
          setLocation(loc);
          setIsLoadingLocation(false);
          resolve(loc);
        },
        (error) => {
          setLocation({ lat: 0, lng: 0, accuracy: 0, error: error.message });
          setIsLoadingLocation(false);
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    });
  }, []);

  const getValidatedLocation =
    useCallback(async (): Promise<LocationState | null> => {
      // Reuse cached GPS if already fetched — avoids double-fetch that causes false GPS failures on check-in/out
      const loc = location && !location.error ? location : await getLocation();
      if (!loc || loc.error) {
        toast.error(
          'ບໍ່ສາມາດຮັບຂໍ້ມູນສະຖານທີ່. ກະລຸນາກົດ "ດຶງຂໍ້ມູນຕຳແໜ່ງໃໝ່" ກ່ອນ.',
        );
        playSound("noGps");
        return null;
      }
      if (geoFenceStatus === "no_coordinates") return loc;
      const dist = distanceToOffice(loc.lat, loc.lng);
      if (dist === null) {
        toast.error("ບໍ່ສາມາດໂຫຼດຂໍ້ມູນສະຖານທີ່ຫ້ອງການໄດ້. ກະລຸນາລອງໃໝ່.");
        return null;
      }
      if (dist > OFFICE_RADIUS_METERS) {
        toast.error(
          `ທ່ານຢູ່ຫ່າງຈາກຫ້ອງການ ${dist} ແມັດ. ຕ້ອງຢູ່ພາຍໃນ ${OFFICE_RADIUS_METERS} ແມັດ.`,
        );
        playSound("outOfOffice");
        return null;
      }
      return loc;
    }, [location, getLocation, distanceToOffice, geoFenceStatus, playSound]);

  const isBlockedDay = useMemo(() => {
    // ອອກວຽກນອກມື້ພັກ: ຄຳຂໍທີ່ອະນຸມັດມີມື້ນີ້ໃນ workDates (ບໍ່ຕິດ "ບໍ່ໄລ່ອັດຕາກິນ" — ເບິ່ງ
    // lib/offsite-work-days.ts) → ວັນເສົາ-ທິດ/ວັນພັກ Check-In ໄດ້ ແຕ່ສະເພາະແບບອອກວຽກນອກ.
    // doc ເກົ່າທີ່ບໍ່ມີ workDates ຍັງຖືກ block ຄືເກົ່າ
    const offsiteWorksToday = !!todayOffsiteRequest?.workDates?.includes(todayIso);
    const restDayBlock = (reason: string, title: string) => {
      if (!offsiteWorksToday) return { blocked: true, reason, title };
      if (isOffsite) return null;
      return {
        blocked: true,
        reason: `${title} — ທ່ານມີອອກວຽກນອກມື້ນີ້ ກະລຸນາຕິດ "ອອກວຽກນອກ" ເພື່ອ Check-In`,
        title: "ອອກວຽກນອກໃນມື້ພັກ",
      };
    };
    const day = isoDateToLocalDate(todayIso).getDay();
    if (day === 0 || day === 6) {
      const block = restDayBlock(
        "ວັນນີ້ເປັນວັນພັກທ້າຍອາທິດ ບໍ່ສາມາດ Check-In ໄດ້",
        "ວັນນີ້ເປັນວັນພັກທ້າຍອາທິດ",
      );
      if (block) return block;
    }
    // Range + scope aware (not just h.date, the legacy single-day field) —
    // a multi-day holiday (e.g. a 3-day Pi Mai Lao entry) must block every
    // day in its range, not only its first day, and only for employees at
    // an in-scope work location.
    const holiday = holidays.find(
      (h) =>
        h.status !== "cancelled" &&
        h.startDate <= todayIso &&
        todayIso <= h.endDate &&
        appliesToLocation(h.scope, workLocationUuid),
    );
    if (holiday) {
      const block = restDayBlock(`ວັນນີ້ເປັນວັນພັກ: ${holiday.name}`, `ວັນພັກ: ${holiday.name}`);
      if (block) return block;
    }
    if (todayLeaveStatus === "blocked")
      return {
        blocked: true,
        reason: "ທ່ານມີວັນລາພັກທີ່ໄດ້ຮັບອະນຸມັດໃນວັນນີ້ ບໍ່ສາມາດ Check-In ໄດ້",
        title: "ທ່ານມີການລາພັກ",
      };
    if (todayTrip)
      return {
        blocked: true,
        reason:
          todayTrip.reason ||
          "ທ່ານກຳລັງໄປທັດສະນະ/ວຽກນອກສະຖານທີ່ເປັນກຸ່ມ ບໍ່ສາມາດ Check-In ໄດ້",
        title: "ທ່ານກຳລັງໄປທັດສະນະ",
      };
    return { blocked: false, reason: "", title: "" };
  }, [
    holidays,
    todayIso,
    todayLeaveStatus,
    todayTrip,
    workLocationUuid,
    todayOffsiteRequest,
    isOffsite,
  ]);

  const handleAttendance = useCallback(
    async (
      type: "checkIn" | "checkOut",
      earlyCheckOutReason?: string,
      policyChoice?: PolicyChoice,
    ) => {
      if (submittingRef.current) return;
      if (!user) {
        toast.error("ບໍ່ເຫັນຂໍ້ມູນຜູ້ໃຊ້. ກະລຸນາເຂົ້າລະບົບອີກຄັ້ງ.");
        return;
      }
      // cache ບອກວ່າຍັງບໍ່ຕອບ → ໂຫຼດໃໝ່ກ່ອນ (ອາດຕອບຈາກເຄື່ອງອື່ນແລ້ວ) ຈຶ່ງບລັອກ
      if (type === "checkOut" && findDueMandatoryForm(myForms)) {
        const fresh = (await refetchMyForms()).data ?? myForms;
        const due = findDueMandatoryForm(fresh);
        if (due) {
          showMandatoryFormToast(
            `ກະລຸນາຕອບແບບສອບຖາມ "${due.title}" ກ່ອນ Check-out (ມື້ນີ້ມື້ສຸດທ້າຍ)`,
            due.id,
          );
          return;
        }
      }
      if (
        type === "checkIn" &&
        (isLoadingLeaveStatus ||
          isLoadingHolidays ||
          isLoadingTrip ||
          isLoadingPolicy)
      ) {
        toast.error("ກຳລັງກວດສອບຂໍ້ມູນ. ກະລຸນາລໍຖ້າ ແລ້ວລອງໃໝ່.");
        return;
      }
      if (type === "checkIn" && isBlockedDay.blocked) {
        toast.error(isBlockedDay.reason);
        return;
      }

      // check-out ຂອງມື້ທີ່ check-in ແບບອອກວຽກນອກ ກໍຕ້ອງມີຄຳຂໍເຊັ່ນກັນ (server ກວດຄືກັນ)
      const needsOffsiteRequest =
        isOffsite || (type === "checkOut" && todayAttendance?.isOffsite === true);
      if (needsOffsiteRequest) {
        if (isLoadingOffsiteRequest) {
          toast.error("ກຳລັງກວດສອບຂໍ້ມູນ. ກະລຸນາລໍຖ້າ ແລ້ວລອງໃໝ່.");
          return;
        }
        if (!todayOffsiteRequest) {
          unlockSounds(["noOffsiteRequest"]);
          toast.error(NO_OFFSITE_REQUEST_MESSAGE);
          playSound("noOffsiteRequest");
          return;
        }
      }

      submittingRef.current = type;
      setSubmittingType(type);
      unlockSounds(
        isOffsite
          ? [type, "noOffsiteRequest"]
          : [type, "outOfOffice", "noGps", "noOffsiteRequest"],
      );

      const mutation =
        type === "checkIn" ? checkInMutRef.current : checkOutMutRef.current;
      const successMsg = isOffsite
        ? type === "checkIn"
          ? "ເຂົ້າວຽກນອກສຳເລັດ"
          : "ອອກວຽກນອກສຳເລັດ"
        : type === "checkIn"
          ? "ເຂົ້າວຽກສຳເລັດແລ້ວ"
          : "ອອກວຽກສຳເລັດແລ້ວ";

      try {
        if (isOffsite) {
          const imageFile = await captureImage(type);
          if (!imageFile) {
            toast.error("ກະລຸນາຖ່າຍຮູບກ່ອນ.");
            return;
          }
          const loc = await getLocation();
          await mutation.mutateAsync({
            user,
            location: loc ? { lat: loc.lat, lng: loc.lng } : undefined,
            accuracy: loc?.accuracy,
            imageFile,
            isOffsite: true,
            ...(type === "checkOut" ? { earlyCheckOutReason } : { policyChoice }),
          });
        } else {
          const loc = await getValidatedLocation();
          if (!loc) return;
          await mutation.mutateAsync({
            user,
            location: { lat: loc.lat, lng: loc.lng },
            accuracy: loc.accuracy,
            ...(type === "checkOut" ? { earlyCheckOutReason } : { policyChoice }),
          });
        }
        toast.success(successMsg);
        playSound(type);
      } catch (error) {
        const code = (error as { code?: string }).code ?? "";
        const detailsCode = (error as { details?: { code?: string } }).details
          ?.code;
        if (detailsCode === MANDATORY_FORM_REQUIRED_CODE) {
          const formId = (error as { details?: { formId?: string } }).details?.formId;
          showMandatoryFormToast(
            error instanceof Error ? error.message : "ກະລຸນາຕອບແບບສອບຖາມກ່ອນ Check-out",
            formId,
          );
          void refetchMyForms();
          return;
        }
        let msg: string;
        if (
          type === "checkIn" &&
          detailsCode === "policy-choice-required" &&
          !policyChoice
        ) {
          // ໂມງ server ຢູ່ໃນຊ່ວງເລືອກ ແຕ່ໂມງເຄື່ອງບໍ່ — ເປີດ popup ໃຫ້ເລືອກ ແລ້ວສົ່ງໃໝ່
          msg = "ກະລຸນາເລືອກວິທີໃຊ້ນະໂຍບາຍພິເສດມື້ນີ້";
          setShowPolicyChoice(true);
        } else if (detailsCode === NO_OFFSITE_REQUEST_CODE) {
          msg = NO_OFFSITE_REQUEST_MESSAGE;
          playSound("noOffsiteRequest");
        } else if (code === "functions/internal"|| code === "functions/unknown") {
          msg = "ເກີດຂໍ້ຜິດພາດ. ກະລຸນາລອງໃໝ່.";
        } else if (code === "functions/unavailable") {
          msg = "ບໍ່ສາມາດເຊື່ອມຕໍ່ server. ກະລຸນາກວດ internet.";
        } else if (code === "functions/unauthenticated") {
          msg = "ກະລຸນາເຂົ້າລະບົບໃໝ່.";
        } else if (
          code === "functions/invalid-argument" &&
          type === "checkOut" &&
          !earlyCheckOutReason
        ) {
          // The dialog reads the device clock, the rule is enforced against the
          // server clock — a device running fast skips the prompt and lands here.
          // Reopen it so the person can actually give the reason.
          msg =
            error instanceof Error
              ? error.message
              : "ກະລຸນາປ້ອນເຫດຜົນການອອກກ່ອນເວລາ.";
          setShowEarlyCheckOutConfirm(true);
        } else {
          msg =
            error instanceof Error
              ? error.message
              : "ເກີດຂໍ້ຜິດພາດ. ກະລຸນາລອງໃໝ່.";
        }
        toast.error(msg);
        // server ກວດ geofence ດ້ວຍຕົວເອງ (recordCheckIn/Out) — ຂໍ້ຄວາມດຽວກັບ client
        if (msg.startsWith("ທ່ານຢູ່ຫ່າງຈາກຫ້ອງການ")) playSound("outOfOffice");
      } finally {
        submittingRef.current = null;
        setSubmittingType(null);
      }
    },
    [
      user,
      isOffsite,
      todayAttendance?.isOffsite,
      todayOffsiteRequest,
      isLoadingOffsiteRequest,
      isBlockedDay,
      isLoadingLeaveStatus,
      isLoadingHolidays,
      isLoadingTrip,
      isLoadingPolicy,
      unlockSounds,
      playSound,
      getLocation,
      getValidatedLocation,
      captureImage,
      myForms,
      refetchMyForms,
      findDueMandatoryForm,
      showMandatoryFormToast,
    ],
  );

  // custom: ຖ້າຕອນນີ້ຢູ່ໃນຊ່ວງ ຫຼັງເວລາມາທັນ..lateUntil ໃຫ້ເລືອກກ່ອນ check-in
  // ລຳດັບກໍລະນີກົງກັບ checkInBaseCase ໃນ functions/src/index.ts
  const handleCheckInClick = useCallback(() => {
    const { hour, minute } = getVientianeHourMinute();
    const baseCase: CheckInBaseCase =
      todayLeaveStatus === "morning_leave"
        ? "morningLeave"
        : isOffsite
          ? "offsite"
          : todayLeaveStatus === "afternoon_leave"
            ? "afternoonLeave"
            : "normal";
    if (isInCustomChoiceWindow(hour * 60 + minute, baseCase, specialPolicy, attendanceTimes)) {
      setShowPolicyChoice(true);
      return;
    }
    handleAttendance("checkIn");
  }, [handleAttendance, todayLeaveStatus, isOffsite, specialPolicy, attendanceTimes]);

  const handleChoosePolicy = useCallback(
    (choice: PolicyChoice) => {
      setShowPolicyChoice(false);
      handleAttendance("checkIn", undefined, choice);
    },
    [handleAttendance],
  );

  // ອອກກ່ອນເວລາເລີກຕ້ອງປ້ອນເຫດຜົນ; server ກວດຄືກັນ (recordCheckOut):
  //   checkOutAt ຂອງກໍລະນີ (ລາເຄິ່ງບ່າຍ / ລາເຄິ່ງເຊົ້າ / ອອກວຽກນອກ / ປົກກະຕິ) · ແມ່ບ້ານ ບໍ່ເກີນ 16:30 ·
  //   CLive ອອກຕອນໃດກໍໄດ້ · ນະໂຍບາຍພິເສດ: ເອົາອັນທີ່ໄວກວ່າ ລະຫວ່າງເວລາເລີກ ກັບ leaveFrom
  //   (custom "morning" → ເວລາປົກກະຕິ)
  const caseCheckOutAt = attendanceTimes[
    todayLeaveStatus === "morning_leave"
      ? "morningLeave"
      : todayAttendance?.isOffsite
        ? "offsite"
        : "normal"
  ].checkOutAt;
  const baseCheckOutCutoffMinutes =
    user?.rolePermissions?.CLive === true
      ? null
      : todayLeaveStatus === "afternoon_leave"
        ? attendanceTimes.afternoonLeave.checkOutAt
        : user?.rolePermissions?.housekeeper === true
          ? Math.min(caseCheckOutAt, HOUSEKEEPER_CHECKOUT_CUTOFF_MINUTES)
          : caseCheckOutAt;
  const checkOutCutoffMinutes = resolveCheckOutCutoff(
    baseCheckOutCutoffMinutes,
    specialPolicy,
    todayAttendance?.policyChoice,
  );

  const handleCheckOutClick = useCallback(() => {
    // ຍັງບໍ່ຕອບແບບສອບຖາມບັງຄັບຕອບ → ໃຫ້ handleAttendance ກວດ/ແຈ້ງເຕືອນກ່ອນ ບໍ່ຕ້ອງໃຫ້ປ້ອນເຫດຜົນອອກກ່ອນເວລາ
    if (findDueMandatoryForm(myForms)) {
      handleAttendance("checkOut");
      return;
    }
    const { hour, minute } = getVientianeHourMinute();
    if (
      checkOutCutoffMinutes != null &&
      hour * 60 + minute < checkOutCutoffMinutes
    ) {
      setShowEarlyCheckOutConfirm(true);
      return;
    }
    handleAttendance("checkOut");
  }, [handleAttendance, checkOutCutoffMinutes, findDueMandatoryForm, myForms]);

  const handleConfirmEarlyCheckOut = useCallback(
    (reason: string) => {
      setShowEarlyCheckOutConfirm(false);
      handleAttendance("checkOut", reason);
    },
    [handleAttendance],
  );

  const officeDistance = useMemo(() => {
    if (!location || location.error) return null;
    return distanceToOffice(location.lat, location.lng);
  }, [distanceToOffice, location]);

  const isWithinOffice = useMemo(() => {
    if (!location || !!location.error) return true;
    if (geoFenceStatus === "no_coordinates") return true;
    // Must match the limit enforced in getValidatedLocation — otherwise
    // the button disables (and badge reads "outside office") for users who
    // are actually still within the allowed check-in radius.
    return officeDistance !== null && officeDistance <= OFFICE_RADIUS_METERS;
  }, [location, officeDistance, geoFenceStatus]);

  const weeklyHistory = useMemo(() => {
    const weekStart = startOfWeek(isoDateToLocalDate(todayIso), {
      weekStartsOn: 1,
    });
    const weekStartIso = format(weekStart, "yyyy-MM-dd");
    const weekEndIso = format(addDays(weekStart, 6), "yyyy-MM-dd");
    return attendanceHistory
      .filter((r) => {
        const d = r.date.slice(0, 10);
        return d >= weekStartIso && d <= weekEndIso;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [attendanceHistory, todayIso]);

  const handleCloseOffsiteDetail = useCallback(
    () => setOffsiteDetail(null),
    [],
  );

  // Normal check-in, unchanged. On its own when there's no OT today, or as the
  // first tab when there is.
  const normalSection = (
    <>
      <DailySummaryCard
        todayAttendance={todayAttendance}
        isLoadingHistory={isLoadingHistory}
        isOffsite={isOffsite}
        onIsOffsiteChange={setIsOffsite}
      />
      {/* Leave status banner */}
      {todayLeaveStatus === "blocked" && (
        <div className="border-destructive/30 bg-destructive/5 flex items-start gap-2 rounded-lg border p-3">
          <AlertTriangle className="text-destructive mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="text-destructive text-sm font-medium">
              {isBlockedDay.title}
            </p>
            <p className="text-destructive/80 mt-0.5 text-xs">
              {isBlockedDay.reason}
            </p>
          </div>
        </div>
      )}
      {todayLeaveStatus === "morning_leave" && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/20">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="text-sm font-medium text-amber-800 dark:text-amber-400">
              ລາພັກເຄິ່ງເຊົ້າ
            </p>
            <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-500">
              ທ່ານລາພັກໃນຕອນເຊົ້າ — ສາມາດ Check-In ໄດ້ຮອດ 14:00 · ທັນ ≤ 12:30 ·
              ຊ້າ 12:31–14:00
            </p>
          </div>
        </div>
      )}
      {specialPolicy && (
        <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 dark:border-sky-900 dark:bg-sky-950/20">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <div>
            <p className="text-sm font-medium text-sky-800 dark:text-sky-400">
              ມື້ນີ້ມີນະໂຍບາຍພິເສດ: {describePolicy(specialPolicy)}
            </p>
            {specialPolicy.isCustom && (
              <p className="mt-0.5 text-xs text-sky-700 dark:text-sky-500">
                {todayAttendance?.policyChoice === "morning"
                  ? "ທ່ານເລືອກ: ໃຊ້ນະໂຍບາຍຕອນເຊົ້າ (ນັບຕົງເວລາ, ເລີກ 17:00)"
                  : todayAttendance?.policyChoice === "evening"
                    ? `ທ່ານໃຊ້: ກັບໄດ້ຕັ້ງແຕ່ ${
                        checkOutCutoffMinutes != null
                          ? formatCutoff(checkOutCutoffMinutes)
                          : "--:--"
                      }`
                    : todayAttendance?.checkIn
                      ? "ມື້ນີ້ບໍ່ໄດ້ໃຊ້ນະໂຍບາຍ (Check-In ຫຼັງເວລາທີ່ກຳນົດ) — ເລີກຕາມເວລາປົກກະຕິ"
                      : "ມື້ໜຶ່ງໃຊ້ໄດ້ພຽງຢ່າງດຽວ — ລະບົບຈະຖາມຕອນ Check-In ຖ້າຕ້ອງເລືອກ"}
              </p>
            )}
          </div>
        </div>
      )}
      {isBlockedDay.blocked && isBlockedDay.reason && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/20">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="text-sm font-medium text-amber-800 dark:text-amber-400">
              {isBlockedDay.title}
            </p>
            <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-500">
              {isBlockedDay.reason}
            </p>
          </div>
        </div>
      )}

      {isLoadingHistory ? (
        <div className="grid grid-cols-2 gap-4">
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      ) : (
        <div className="mb-2 space-y-2">
          <div className="grid grid-cols-2 gap-4">
            <Button
              size="lg"
              className="h-16 text-lg"
              onClick={handleCheckInClick}
              disabled={
                isBlockedDay.blocked ||
                isLoadingLeaveStatus ||
                isLoadingHolidays ||
                isLoadingTrip ||
                isLoadingPolicy ||
                submittingType !== null ||
                checkInMutation.isPending ||
                // ກ່ອນ history ໂຫຼດແລ້ວ todayAttendance = null — ຢ່າໃຫ້ກົດ Check-In ຊ້ຳ
                isLoadingHistory ||
                !!todayAttendance?.checkIn ||
                (!isOffsite && !isWithinOffice)
              }
            >
              {checkInMutation.isPending ||
              submittingType === "checkIn" ||
              isLoadingLeaveStatus ||
              isLoadingHolidays ||
              isLoadingTrip ||
              isLoadingPolicy ? (
                <Spinner className="mr-2" />
              ) : (
                <LogIn className="mr-2 h-5 w-5" />
              )}
              Check In
            </Button>

            <Button
              size="lg"
              variant="outline"
              className="h-16 text-lg"
              onClick={handleCheckOutClick}
              disabled={
                submittingType !== null ||
                checkOutMutation.isPending ||
                !todayAttendance?.checkIn ||
                !!todayAttendance?.checkOut ||
                (!isOffsite && !isWithinOffice)
              }
            >
              {checkOutMutation.isPending || submittingType === "checkOut" ? (
                <Spinner className="mr-2" />
              ) : (
                <LogOut className="mr-2 h-5 w-5" />
              )}
              Check Out
            </Button>
          </div>
        </div>
      )}

      <LocationCard
        location={location}
        isLoadingLocation={isLoadingLocation}
        isWithinOffice={isWithinOffice}
        geoFenceStatus={geoFenceStatus}
        officeDistance={officeDistance}
        onRefresh={getLocation}
      />

      <CameraCapture
        open={cameraOpen}
        onOpenChange={handleCameraClose}
        onCapture={handleCameraCapture}
        title={cameraType === "checkIn" ? "ຖ່າຍຮູບເຂົ້າວຽກ" : "ຖ່າຍຮູບອອກວຽກ"}
      />

      <WeeklyHistoryCard
        weeklyHistory={weeklyHistory}
        isLoadingHistory={isLoadingHistory}
        onSelectOffsiteDetail={setOffsiteDetail}
      />

      <OffsiteDetailDialog
        detail={offsiteDetail}
        onClose={handleCloseOffsiteDetail}
      />

      <EarlyCheckOutDialog
        open={showEarlyCheckOutConfirm}
        isSubmitting={
          submittingType === "checkOut" || checkOutMutation.isPending
        }
        cutoffLabel={formatCutoff(
          checkOutCutoffMinutes ?? attendanceTimes.normal.checkOutAt,
        )}
        onConfirm={handleConfirmEarlyCheckOut}
        onCancel={() => setShowEarlyCheckOutConfirm(false)}
      />

      <PolicyChoiceDialog
        open={showPolicyChoice}
        leaveFrom={
          specialPolicy?.leaveFromMin != null
            ? minutesToHhmm(specialPolicy.leaveFromMin)
            : "--:--"
        }
        onChoose={handleChoosePolicy}
        onCancel={() => setShowPolicyChoice(false)}
      />
    </>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-foreground text-2xl font-bold">
          Check-In / Check-Out
        </h1>
        <p className="text-muted-foreground">
          ບັນທຶກການເຂົ້າຮ່ວມຂອງທ່ານດ້ວຍການຢັ້ງຢືນ GPS
        </p>
      </div>

      <LiveClock />

      {otRequest && user ? (
        // OT usually falls on a weekend or holiday, when normal check-in is
        // blocked anyway — open on the OT tab then.
        <Tabs defaultValue={isBlockedDay.blocked ? "ot" : "normal"}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="normal">Check-in ທົ່ວໄປ</TabsTrigger>
            <TabsTrigger value="ot">Check-in OT</TabsTrigger>
          </TabsList>
          <TabsContent value="normal" className="space-y-6">
            {normalSection}
          </TabsContent>
          <TabsContent value="ot">
            <OTCheckInPanel user={user} otRequest={otRequest} todayIso={todayIso} />
          </TabsContent>
        </Tabs>
      ) : (
        normalSection
      )}
    </div>
  );
}
