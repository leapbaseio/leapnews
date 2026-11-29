import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { parseDateTime } from '@internationalized/date';
import {
  Button,
  Calendar,
  CalendarCell,
  CalendarGrid,
  DateInput,
  DatePicker,
  DateSegment,
  FieldError,
  Group,
  Label,
  Popover,
  Text,
} from 'react-aria-components/DatePicker';
import { Heading } from 'react-aria-components/Heading';
import { Dialog } from 'react-aria-components/Dialog';

export function ScheduleTime({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <DatePicker
      className="field"
      granularity="minute"
      isRequired
      value={value ? parseDateTime(value) : null}
      onChange={(date) => onChange(date?.toString().slice(0, 16) ?? '')}
    >
      <Label>Local send time</Label>
      <Group className="schedule-field">
        <DateInput className="schedule-segments">
          {(segment) => <DateSegment segment={segment} />}
        </DateInput>
        <Button className="icon-button" aria-label="Choose send date">
          <CalendarDays size={16} />
        </Button>
      </Group>
      <Text slot="description" className="field-hint">
        Time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. Readers
        are selected when the issue starts.
      </Text>
      <FieldError className="field-hint" />
      <Popover className="control-popover" offset={4}>
        <Dialog aria-label="Choose send date" className="schedule-calendar">
          <Calendar>
            <header>
              <Button slot="previous" className="icon-button">
                <ChevronLeft size={16} />
              </Button>
              <Heading />
              <Button slot="next" className="icon-button">
                <ChevronRight size={16} />
              </Button>
            </header>
            <CalendarGrid>
              {(date) => <CalendarCell date={date} />}
            </CalendarGrid>
          </Calendar>
        </Dialog>
      </Popover>
    </DatePicker>
  );
}
