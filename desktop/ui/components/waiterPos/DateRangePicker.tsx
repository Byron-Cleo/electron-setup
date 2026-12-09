import { useState } from "react"
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

interface DateRangePickerProps {
  from: Date
  to: Date
  onChange: (from: Date, to: Date) => void
  placeholder?: string
}

export function DateRangePicker({ from, to, onChange, placeholder = "Select date range" }: DateRangePickerProps) {
  const [open, setOpen] = useState(false)
  const [hoveredDate, setHoveredDate] = useState<Date | null>(null)
  const [viewMonth, setViewMonth] = useState(new Date())

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const daysInMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  const firstDayOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1).getDay()
  const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  const isBefore = (a: Date, b: Date) => a < b
  const isAfter = (a: Date, b: Date) => a > b

  const days = Array.from({ length: daysInMonth(viewMonth) }, (_, i) => {
    const day = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), i + 1)
    const isSelected = isSameDay(day, from) || isSameDay(day, to) || (isAfter(day, from) && isBefore(day, to))
    const isStart = isSameDay(day, from)
    const isEnd = isSameDay(day, to)
    const isInRange = isAfter(day, from) && isBefore(day, to)
    const isToday = isSameDay(day, today)
    const isHovered = hoveredDate && isSameDay(day, hoveredDate)
    const isDisabled = isAfter(day, today)

    return { day, isSelected, isStart, isEnd, isInRange, isToday, isHovered, isDisabled }
  })

  function handleDayClick(day: Date) {
    if (isAfter(day, today)) return
    if (isBefore(day, from) || isSameDay(day, from)) {
      onChange(day, to)
    } else {
      onChange(from, day)
    }
    setOpen(false)
  }

  function handleDayHover(day: Date) {
    setHoveredDate(day)
  }

  function prevMonth() {
    setViewMonth(d => new Date(d.getFullYear(), d.getMonth() - 1, 1))
  }

  function nextMonth() {
    setViewMonth(d => new Date(d.getFullYear(), d.getMonth() + 1, 1))
  }

  const formatDate = (date: Date) => date.toLocaleDateString("en-KE", { day: "2-digit", month: "2-digit", year: "numeric" })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="w-full justify-start text-left pl-3 pr-2 py-1.5"
          aria-label="Select date range"
        >
          <Calendar className="mr-2 h-4 w-4 text-muted-foreground" />
          <span className="text-sm">
            {placeholder}: {formatDate(from)} - {formatDate(to)}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" side="bottom" align="start">
        <div className="flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="icon" onClick={prevMonth} aria-label="Previous month">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="font-medium text-sm">
              {viewMonth.toLocaleDateString("en-KE", { month: "long", year: "numeric" })}
            </span>
            <Button variant="ghost" size="icon" onClick={nextMonth} aria-label="Next month">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="text-center text-xs text-muted-foreground py-1">
                {d}
              </div>
            ))}
            {Array.from({ length: firstDayOfMonth(viewMonth) }).map((_, i) => (
              <div key={`empty-${i}`} className="h-8" />
            ))}
            {days.map(({ day, isSelected, isStart, isEnd, isInRange, isToday, isHovered, isDisabled }) => (
              <button
                key={day.toISOString()}
                onClick={() => handleDayClick(day)}
                onMouseEnter={() => handleDayHover(day)}
                onMouseLeave={() => setHoveredDate(null)}
                disabled={isDisabled}
                className={cn(
                  "relative h-8 w-8 rounded-full text-sm font-medium transition-colors",
                  isDisabled
                    ? "text-muted-foreground/30 cursor-not-allowed"
                    : isSelected
                      ? "bg-primary text-primary-foreground"
                      : isInRange
                        ? "bg-primary/20 text-primary"
                        : isToday
                          ? "ring-2 ring-primary"
                          : "hover:bg-accent hover:text-accent-foreground",
                  isStart && "rounded-l-full",
                  isEnd && "rounded-r-full",
                  isHovered && !isDisabled && "bg-accent/50"
                )}
              >
                {day.getDate()}
              </button>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}