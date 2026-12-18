/**
 * Compact V6.5 event tail for live execution / home.
 */

import React, { useEffect, useState } from "react";
import { Box, Text } from "ink";
import { readV65Events, type V65Event } from "../../v65/events.js";

export function V65EventFeed(props: {
  workspace: string;
  limit?: number;
  narrow?: boolean;
}): React.ReactElement | null {
  const [events, setEvents] = useState<V65Event[]>([]);

  useEffect(() => {
    const load = () => {
      try {
        setEvents(readV65Events(props.workspace, { limit: props.limit ?? 8 }));
      } catch {
        setEvents([]);
      }
    };
    load();
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, [props.workspace, props.limit]);

  if (events.length === 0) return null;

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold dimColor>
        V6.5 events
      </Text>
      {events.map((e) => (
        <Text key={e.event_id} dimColor>
          {e.timestamp.slice(11, 19)} {e.type}
          {props.narrow ? "" : ` ${JSON.stringify(e.payload).slice(0, 80)}`}
        </Text>
      ))}
    </Box>
  );
}
