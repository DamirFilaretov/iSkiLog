import { useEffect, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Star } from "lucide-react"
import { createSet } from "../data/setsWriteApi"
import { updateSetInDb } from "../data/setsUpdateDeleteApi"
import { ensureCalendarSeason } from "../data/seasonsApi"
import { withTimeoutRetry, type AttemptFailure } from "../data/withTimeoutRetry"
import { saveDiagnostics } from "../data/saveDiagnostics"

import AddSetHeader from "../components/addSet/AddSetHeader"
import EventTypeSelect from "../components/addSet/EventTypeSelect"
import BaseFields from "../components/addSet/BaseFields"
import SlalomFields from "../components/addSet/SlalomFields"
import TricksFields from "../components/addSet/TricksFields"
import JumpFields from "../components/addSet/JumpFields"
import OtherFields from "../components/addSet/OtherFields"
import SaveSetButton from "../components/addSet/SaveSetButton"

import type { EventKey, SkiSet, StructuredNotes, TrickType } from "../types/sets"
import { emptyNotes } from "../types/sets"
import { useSetsStore } from "../store/setsStore"
import { usePreferences } from "../lib/preferences"

// Some older WebViews expose getRandomValues but lack randomUUID.
function newRequestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
}

function todayLocalIsoDate() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function isEventKey(v: string | null): v is EventKey {
  return v === "slalom" || v === "tricks" || v === "jump" || v === "other"
}

function isAllowedSlalomBuoysValue(value: number) {
  if (!Number.isFinite(value)) return false
  const fractional = ((value % 1) + 1) % 1
  const rounded = Math.round(fractional * 100) / 100
  return rounded === 0 || rounded === 0.25 || rounded === 0.5
}

export default function AddSet() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { preferences } = usePreferences()
  const {
    addSet,
    updateSet,
    getSetById,
    getSeasonForYear,
    upsertSeason,
    setActiveSeasonId
  } = useSetsStore()

  const editId = searchParams.get("id") ?? ""
  const isEditing = Boolean(editId)

  const editingSet = isEditing ? getSetById(editId) : undefined

  const [event, setEvent] = useState<EventKey>("slalom")
  const [date, setDate] = useState(todayLocalIsoDate())
  const [time, setTime] = useState("")
  const [isFavorite, setIsFavorite] = useState(false)
  const [notes, setNotes] = useState<StructuredNotes>(emptyNotes)

  const [slalomBuoys, setSlalomBuoys] = useState<number | null>(null)
  const [slalomRopeLength, setSlalomRopeLength] = useState("")
  const [slalomSpeed, setSlalomSpeed] = useState("")
  const [slalomPassesCount, setSlalomPassesCount] = useState<number | null>(6)

  const [tricksDuration, setTricksDuration] = useState<number | null>(15)
  const [tricksType, setTricksType] = useState<TrickType>("hands")

  const [jumpSubEvent, setJumpSubEvent] = useState<"jump" | "cuts">("jump")
  const [jumpAttempts, setJumpAttempts] = useState<number | null>(null)
  const [jumpPassed, setJumpPassed] = useState<number | null>(null)
  const [jumpMade, setJumpMade] = useState<number | null>(null)
  const [jumpDistance, setJumpDistance] = useState<number | null>(null)
  const [cutsType, setCutsType] = useState<"cut_pass" | "open_cuts">("cut_pass")
  const [cutsCount, setCutsCount] = useState<number | null>(null)
  const [otherName, setOtherName] = useState("")
  const [otherDuration, setOtherDuration] = useState<number | null>(15)

  // One identity per open form, including manual retries after a lost reply.
  const [requestId] = useState(newRequestId)
  const previousDraft = useRef<string | null>(null)
  const changedSinceAttempt = useRef(false)
  const saving = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const maxDate = todayLocalIsoDate()

  function parseSpeedInput(value: string) {
    const numeric = Number.parseFloat(value)
    return Number.isFinite(numeric) ? numeric : null
  }

  function roundWhole(value: number) {
    return Math.round(value)
  }

  function toMphFromPreference(value: number, unit: "kmh" | "mph") {
    if (unit === "kmh") return value / 1.60934
    return value
  }

  function fromMphToPreference(value: number, unit: "kmh" | "mph") {
    if (unit === "kmh") return value * 1.60934
    return value
  }

  function toMetersFromPreference(value: number, unit: "meters" | "feet") {
    if (unit === "feet") return value / 3.28084
    return value
  }

  function fromMetersToPreference(value: number, unit: "meters" | "feet") {
    if (unit === "feet") return value * 3.28084
    return value
  }

  useEffect(() => {
    if (!isEditing) {
      const fromUrl = searchParams.get("event")
      if (fromUrl === "cuts") {
        setEvent("jump")
        setJumpSubEvent("cuts")
        return
      }
      if (isEventKey(fromUrl)) setEvent(fromUrl)
    }
  }, [isEditing, searchParams])

  useEffect(() => {
    if (!editingSet) return

    setEvent(editingSet.event)
    setDate(editingSet.date)
    setTime(editingSet.timeOfDay ?? "")
    setIsFavorite(editingSet.isFavorite)
    const loadedNotes =
      typeof editingSet.notes === "string"
        ? { ...emptyNotes, other: editingSet.notes as string }
        : editingSet.notes
    setNotes(loadedNotes)

    if (editingSet.event === "slalom") {
      setSlalomBuoys(editingSet.data.buoys)
      setSlalomRopeLength(editingSet.data.ropeLength)
      setSlalomPassesCount(editingSet.data.passesCount ?? 0)
      const speedValue = parseSpeedInput(editingSet.data.speed)
      if (speedValue === null) {
        setSlalomSpeed("")
      } else {
        const converted = fromMphToPreference(speedValue, preferences.speedUnit)
        setSlalomSpeed(String(roundWhole(converted)))
      }
    }

    if (editingSet.event === "tricks") {
      setTricksDuration(editingSet.data.duration)
      setTricksType(editingSet.data.trickType)
    }

    if (editingSet.event === "jump") {
      setJumpSubEvent(editingSet.data.subEvent ?? "jump")
      setJumpAttempts(editingSet.data.attempts)
      setJumpPassed(editingSet.data.passed)
      setJumpMade(editingSet.data.made)
      if (editingSet.data.distance === null || editingSet.data.distance === undefined) {
        setJumpDistance(null)
      } else {
        const converted = fromMetersToPreference(editingSet.data.distance, preferences.ropeUnit)
        const rounded = Math.round(converted * 100) / 100
        setJumpDistance(Number.isFinite(rounded) ? rounded : null)
      }
      if (editingSet.data.subEvent === "cuts") {
        setCutsType(editingSet.data.cutsType ?? "cut_pass")
        setCutsCount(editingSet.data.cutsCount ?? null)
      }
    }

    if (editingSet.event === "other") {
      setOtherName(editingSet.data.name)
      setOtherDuration(editingSet.data.duration ?? 15)
    }
  }, [editingSet, preferences.ropeUnit])

  function clampNonNegative(value: number) {
    return value < 0 ? 0 : value
  }

  function handleJumpAttemptsChange(value: number | null) {
    setJumpAttempts(value)

    if (jumpSubEvent !== "jump") return
    if (value === null) return

    if (jumpPassed !== null) {
      const computed = clampNonNegative(value - jumpPassed)
      setJumpMade(computed)
      return
    }

    if (jumpMade !== null) {
      const computed = clampNonNegative(value - jumpMade)
      setJumpPassed(computed)
    }
  }

  function handleJumpPassedChange(value: number | null) {
    setJumpPassed(value)

    if (jumpSubEvent !== "jump") return
    if (value === null) return

    if (jumpAttempts !== null) {
      const computed = clampNonNegative(jumpAttempts - value)
      setJumpMade(computed)
      return
    }

    if (jumpMade !== null) {
      setJumpAttempts(value + jumpMade)
    }
  }

  function handleJumpMadeChange(value: number | null) {
    setJumpMade(value)

    if (jumpSubEvent !== "jump") return
    if (value === null) return

    if (jumpAttempts !== null) {
      const computed = clampNonNegative(jumpAttempts - value)
      setJumpPassed(computed)
      return
    }

    if (jumpPassed !== null) {
      setJumpAttempts(value + jumpPassed)
    }
  }

  const dateMissing = !date
  const dateIsInFuture = date > maxDate

  const buoysInvalid =
    event === "slalom" && slalomBuoys !== null && slalomBuoys > 6
  const buoysStepInvalid =
    event === "slalom" &&
    slalomBuoys !== null &&
    !isAllowedSlalomBuoysValue(slalomBuoys)
  const buoysError = buoysInvalid
    ? "Buoys cannot be more than 6."
    : buoysStepInvalid
      ? "Only full buoys, .25, or .5 values are allowed."
      : ""

  const requiredMissing = (() => {
    if (event === "slalom") {
      return slalomBuoys === null || !slalomRopeLength || !slalomSpeed || slalomPassesCount === null
    }
    if (event === "tricks") {
      return tricksDuration === null
    }
    if (event === "jump") {
      if (jumpSubEvent === "jump") {
        return jumpAttempts === null
      }
      return cutsCount === null || !cutsType
    }
    return !otherName.trim() || otherDuration === null
  })()

  const canSave =
    !dateMissing && !dateIsInFuture && !isSubmitting && !buoysInvalid && !buoysStepInvalid && !requiredMissing

  function buildSetObject(id: string, seasonId: string | null): SkiSet {
    if (event === "slalom") {
      const parsedSpeed = parseSpeedInput(slalomSpeed)
      const normalizedSpeed =
        parsedSpeed === null
          ? ""
          : String(roundWhole(toMphFromPreference(parsedSpeed, preferences.speedUnit)))
      return {
        id,
        event,
        date,
        timeOfDay: time || null,
        seasonId,
        isFavorite,
        notes,
        data: {
          buoys: slalomBuoys,
          ropeLength: slalomRopeLength,
          speed: normalizedSpeed,
          passesCount: slalomPassesCount
        }
      }
    }

    if (event === "tricks") {
      return {
        id,
        event,
        date,
        timeOfDay: time || null,
        seasonId,
        isFavorite,
        notes,
        data: {
          duration: tricksDuration,
          trickType: tricksType
        }
      }
    }

    if (event === "jump") {
      const normalizedDistance =
        jumpSubEvent === "jump" && jumpDistance !== null
          ? toMetersFromPreference(jumpDistance, preferences.ropeUnit)
          : null
      return {
        id,
        event,
        date,
        timeOfDay: time || null,
        seasonId,
        isFavorite,
        notes,
        data: {
          subEvent: jumpSubEvent,
          attempts: jumpSubEvent === "jump" ? jumpAttempts : null,
          passed: jumpSubEvent === "jump" ? jumpPassed : null,
          made: jumpSubEvent === "jump" ? jumpMade : null,
          distance: normalizedDistance,
          cutsType: jumpSubEvent === "cuts" ? cutsType : null,
          cutsCount: jumpSubEvent === "cuts" ? cutsCount : null
        }
      }
    }

    return {
      id,
      event: "other",
      date,
      timeOfDay: time || null,
      seasonId,
      isFavorite,
      notes,
      data: {
        name: otherName,
        duration: otherDuration
      }
    }
  }

  async function ensureSeasonIdForDate(targetDate: string, onFailure: (failure: AttemptFailure) => void) {
    const year = Number(targetDate.slice(0, 4))
    const existing = getSeasonForYear(year)
    const current = year === new Date().getFullYear()
    if (existing && (!current || existing.isActive)) return existing.id

    const season = await withTimeoutRetry(
      signal => ensureCalendarSeason(year, current, signal),
      { retryGatewayErrors: true, onFailure }
    )
    upsertSeason(season)
    if (current) setActiveSeasonId(season.id)
    return season.id
  }

  async function handleSave() {
    if (requiredMissing) {
      setError("Please fill out all required fields.")
      return
    }

    if (buoysInvalid) {
      setError("Buoys cannot be more than 6.")
      return
    }

    if (buoysStepInvalid) {
      setError("Buoys must be a whole number, or end in .25 or .5.")
      return
    }

    if (dateIsInFuture) {
      setError("Date cannot be in the future.")
      return
    }

    if (saving.current || dateMissing) return
    saving.current = true
    setIsSubmitting(true)
    setError(null)
    const diagnostics = saveDiagnostics(requestId, isEditing)
    const { onFailure } = diagnostics

    try {
      const seasonId = await ensureSeasonIdForDate(date, onFailure)
      if (isEditing && editingSet) {
        diagnostics.start("update")
        const updated = buildSetObject(editingSet.id, seasonId)
        await updateSetInDb({ set: updated, previousEvent: editingSet.event, onFailure })
        diagnostics.start("display")
        updateSet(updated)
        navigate(`/set/${updated.id}`, { replace: true })
        return
      }

      diagnostics.start("create")
      const draft = buildSetObject("temp", seasonId)
      const snapshot = JSON.stringify(draft)
      if (previousDraft.current !== null && previousDraft.current !== snapshot) {
        changedSinceAttempt.current = true
      }
      previousDraft.current = snapshot
      const saved = await createSet(draft, requestId, onFailure)
      const set = { ...draft, id: saved.id }
      // The first attempt may have committed before the skier edited the form.
      // Apply those changes to that row instead of silently losing the edits.
      if (saved.replayed && changedSinceAttempt.current) {
        diagnostics.start("update")
        await updateSetInDb({ set, previousEvent: saved.event, onFailure })
      }
      diagnostics.start("display")
      addSet(set)
      navigate("/", { replace: true })
    } catch (err) {
      setError(diagnostics.report(err))
      saving.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50" data-tutorial="add-set-form">
      <AddSetHeader
        disabled={isSubmitting}
        rightAction={
          <button
            type="button"
            onClick={() => setIsFavorite(prev => !prev)}
            disabled={isSubmitting}
            className={[
              "h-10 w-10 rounded-full bg-white shadow-sm flex items-center justify-center transition",
              isFavorite ? "text-amber-500" : "text-slate-400 hover:text-amber-500"
            ].join(" ")}
            aria-label={isFavorite ? "Remove from favourites" : "Mark as favourite"}
            title={isFavorite ? "Favourite set" : "Not favourite"}
          >
            <Star className="h-5 w-5" fill={isFavorite ? "currentColor" : "none"} />
          </button>
        }
      />

      <fieldset disabled={isSubmitting} className="min-w-0 px-4 space-y-4 pb-28">
        <EventTypeSelect value={event} onChange={setEvent} />

        {event === "slalom" && (
          <SlalomFields
            buoys={slalomBuoys}
            ropeLength={slalomRopeLength}
            speed={slalomSpeed}
            passesCount={slalomPassesCount}
            onBuoysChange={setSlalomBuoys}
            onRopeLengthChange={setSlalomRopeLength}
            onSpeedChange={setSlalomSpeed}
            onPassesCountChange={setSlalomPassesCount}
            buoysError={buoysError}
          />
        )}

        {event === "tricks" && (
          <TricksFields
            duration={tricksDuration}
            onDurationChange={setTricksDuration}
            trickType={tricksType}
            onTrickTypeChange={setTricksType}
          />
        )}

        {event === "jump" && (
          <JumpFields
            subEvent={jumpSubEvent}
            onSubEventChange={setJumpSubEvent}
            attempts={jumpAttempts}
            passed={jumpPassed}
            made={jumpMade}
            distance={jumpDistance}
            distanceUnit={preferences.ropeUnit}
            onDistanceChange={setJumpDistance}
            cutsType={cutsType}
            onCutsTypeChange={setCutsType}
            cutsCount={cutsCount}
            onCutsCountChange={setCutsCount}
            onAttemptsChange={handleJumpAttemptsChange}
            onPassedChange={handleJumpPassedChange}
            onMadeChange={handleJumpMadeChange}
          />
        )}

        {event === "other" && (
          <OtherFields
            name={otherName}
            duration={otherDuration}
            onNameChange={setOtherName}
            onDurationChange={setOtherDuration}
          />
        )}

        <BaseFields
          date={date}
          onDateChange={setDate}
          time={time}
          onTimeChange={setTime}
          maxDate={maxDate}
          dateError={dateMissing ? "Choose a date" : dateIsInFuture ? "Date cannot be in the future" : ""}
          notes={notes}
          onNotesChange={setNotes}
        />

        {error && (
          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <p role="alert" className="text-sm font-medium text-red-600">{error}</p>
          </div>
        )}
      </fieldset>

      <SaveSetButton
        onSave={handleSave}
        disabled={!canSave || isSubmitting}
        label={isSubmitting ? "Saving…" : isEditing ? "Update Set" : "Save Set"}
      />
    </div>
  )
}
