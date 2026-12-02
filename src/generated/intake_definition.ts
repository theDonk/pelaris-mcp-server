// GENERATED FILE. Do not edit by hand.
// Generated from the app's intake definition export: intake_v5, version 5.
// Regenerate with: npm run generate:intake -- <path to the intake definition JSON>

export type IntakeOptionValue = string | number | boolean;

export interface IntakeOption {
  value: IntakeOptionValue;
  label?: string;
}

export interface IntakeRowField {
  key: string;
  type: string;
  label?: string;
  min?: number;
  max?: number;
  options?: readonly IntakeOption[];
  legacyValues?: readonly IntakeOptionValue[];
  appliesTo?: readonly string[];
  meaning?: string;
  fields?: readonly IntakeRowField[];
}

export interface IntakeQuestionSpec {
  key: string;
  step: string;
  target: "answers" | "freeText";
  type: string;
  selection?: string;
  answerShape?: string;
  valueType?: string;
  label?: string;
  required?: boolean;
  options?: readonly IntakeOption[];
  legacyValues?: readonly IntakeOptionValue[];
  days?: readonly string[];
  stateOptions?: readonly string[];
  repeatable?: Readonly<Record<string, number>>;
  maxItems?: number;
  dynamic?: boolean;
  keyPrefix?: string;
  rowFields?: readonly IntakeRowField[];
  meaning?: string;
}

export const INTAKE_DEFINITION_ID = "intake_v5";
export const INTAKE_DEFINITION_VERSION = 5;

export const INTAKE_QUESTIONS: readonly IntakeQuestionSpec[] = [
  {
    "key": "goal_picks",
    "step": "goal",
    "target": "answers",
    "type": "choice_chips",
    "selection": "multi",
    "label": "Goal picks",
    "options": [
      {
        "value": "get_stronger",
        "label": "Get stronger"
      },
      {
        "value": "race_event",
        "label": "An event or race"
      },
      {
        "value": "build_fitness",
        "label": "Build fitness"
      },
      {
        "value": "move_feel_better",
        "label": "Move and feel better"
      },
      {
        "value": "sport_season",
        "label": "My sport season"
      }
    ],
    "meaning": "What the athlete is training for, picked from the list. Sets the main aim of the plan."
  },
  {
    "key": "goal_not_sure",
    "step": "goal",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "Not sure yet",
    "options": [
      {
        "value": "not_sure",
        "label": "Not sure yet"
      }
    ],
    "meaning": "The athlete has no goal yet. The coach builds a balanced plan and helps them find one, and never invents a goal for them."
  },
  {
    "key": "north_star_raw",
    "step": "goal",
    "target": "freeText",
    "type": "text_prompt",
    "label": "In your own words",
    "meaning": "The goal in the athlete's own words. The truest statement of what they want, and it outranks the picks."
  },
  {
    "key": "events",
    "step": "goal",
    "target": "answers",
    "type": "repeatable_text_list",
    "selection": "multi",
    "answerShape": "event_rows",
    "label": "Events",
    "maxItems": 3,
    "rowFields": [
      {
        "key": "event_type",
        "type": "choice",
        "label": "What kind of event?",
        "options": [
          {
            "value": "run",
            "label": "Run"
          },
          {
            "value": "ride",
            "label": "Ride"
          },
          {
            "value": "swim",
            "label": "Swim"
          },
          {
            "value": "triathlon",
            "label": "Triathlon"
          },
          {
            "value": "hyrox",
            "label": "HYROX"
          },
          {
            "value": "crossfit_comp",
            "label": "CrossFit comp"
          },
          {
            "value": "swimrun",
            "label": "Swimrun"
          },
          {
            "value": "team_sport_fixture",
            "label": "Team sport fixture"
          },
          {
            "value": "other",
            "label": "Other"
          }
        ],
        "meaning": "The kind of event the athlete is training for. Decides which sports and energy systems the plan builds toward."
      },
      {
        "key": "event_format",
        "type": "text",
        "label": "Distance or division",
        "meaning": "The distance or division of the event, as picked or typed (10 km, Olympic, Doubles). Sets how long and how hard the event is."
      },
      {
        "key": "event_name",
        "type": "text",
        "label": "Event name",
        "meaning": "The name of the event. Lets the coach talk about it by name."
      },
      {
        "key": "event_distance",
        "type": "text",
        "label": "Distance",
        "meaning": "What the event is, as one line (10 km, Olympic triathlon, HYROX Doubles, 100 km ride). The kind and the distance or division together."
      },
      {
        "key": "event_date",
        "type": "iso_date",
        "label": "Event date",
        "meaning": "The day of the event, as an ISO date. Sets how many weeks the plan has and when it peaks and tapers."
      },
      {
        "key": "event_target_value",
        "type": "number",
        "label": "Goal time or target",
        "meaning": "The result the athlete wants at the event. A goal time is stored in seconds. Sets the paces the plan trains."
      },
      {
        "key": "event_target_metric",
        "type": "choice",
        "label": "What the target measures",
        "options": [
          {
            "value": "time",
            "label": "Finish time"
          }
        ],
        "legacyValues": [
          "time_seconds",
          "distance_m",
          "weight_kg",
          "other"
        ],
        "meaning": "What the event target measures. The app stores a goal time, so the target value is seconds."
      }
    ],
    "meaning": "Every event the athlete is training for, one row each: a distance by a date. A row with no date is a goal to work toward, not an event. Which event leads and how the plan builds between them is the coach's judgement."
  },
  {
    "key": "activities",
    "step": "where_youre_at",
    "target": "answers",
    "type": "choice_chips",
    "selection": "multi",
    "answerShape": "activity_rows",
    "label": "Activities",
    "options": [
      {
        "value": "strength",
        "label": "Gym"
      },
      {
        "value": "run",
        "label": "Running"
      },
      {
        "value": "ride",
        "label": "Cycling"
      },
      {
        "value": "swim",
        "label": "Swimming"
      },
      {
        "value": "sport",
        "label": "Team sport"
      },
      {
        "value": "hyrox",
        "label": "HYROX"
      },
      {
        "value": "crossfit",
        "label": "CrossFit"
      },
      {
        "value": "yoga",
        "label": "Yoga"
      },
      {
        "value": "pilates",
        "label": "Pilates"
      },
      {
        "value": "rowing",
        "label": "Rowing"
      },
      {
        "value": "hiking",
        "label": "Hiking"
      },
      {
        "value": "walking",
        "label": "Walking"
      },
      {
        "value": "boxing",
        "label": "Boxing"
      },
      {
        "value": "climbing",
        "label": "Climbing"
      },
      {
        "value": "other",
        "label": "Sport not on the list"
      }
    ],
    "stateOptions": [
      "active",
      "used_to",
      "interested"
    ],
    "repeatable": {
      "sport": 3
    },
    "rowFields": [
      {
        "key": "id",
        "type": "option_value",
        "label": "Activity",
        "meaning": "Which activity this row is about. A team sport is a row with id sport, and an athlete can hold up to three of them."
      },
      {
        "key": "state",
        "type": "choice",
        "label": "Where they are with it",
        "options": [
          {
            "value": "active",
            "label": "Doing it now"
          },
          {
            "value": "used_to",
            "label": "Used to"
          },
          {
            "value": "interested",
            "label": "New to me"
          }
        ],
        "meaning": "Whether the athlete does this now, used to do it, or wants to start. Sets how much of it to plan and how gently to begin."
      },
      {
        "key": "sessions_per_week",
        "type": "number",
        "label": "Sessions a week now",
        "min": 0,
        "max": 21,
        "meaning": "How many times a week the athlete does this activity today. The starting load for the plan."
      },
      {
        "key": "minutes_per_session",
        "type": "number",
        "label": "Minutes a session now",
        "min": 5,
        "max": 360,
        "meaning": "How long one session of this activity usually lasts today. The starting session length for the plan."
      },
      {
        "key": "target_sessions_per_week",
        "type": "number",
        "label": "Sessions a week wanted",
        "min": 0,
        "max": 21,
        "meaning": "How many times a week the athlete wants to do this activity in the plan. A pinned target the coach keeps to."
      },
      {
        "key": "target_minutes_per_session",
        "type": "number",
        "label": "Minutes a session wanted",
        "min": 5,
        "max": 360,
        "meaning": "How long the athlete wants each session of this activity to be in the plan. A pinned target the coach keeps to."
      },
      {
        "key": "focus_targets",
        "type": "text_list",
        "label": "Focus",
        "meaning": "What the athlete wants to work on inside this activity, in their own words. Shapes the content of those sessions."
      },
      {
        "key": "details",
        "type": "map",
        "label": "Details",
        "meaning": "Extra facts about this activity that change what a realistic session looks like.",
        "fields": [
          {
            "key": "for_how_long",
            "type": "choice",
            "label": "For how long",
            "options": [
              {
                "value": "weeks",
                "label": "Weeks"
              },
              {
                "value": "months",
                "label": "Months"
              },
              {
                "value": "1_to_2_years",
                "label": "1 to 2 years"
              },
              {
                "value": "years",
                "label": "Years"
              }
            ],
            "meaning": "How long the athlete has been doing this activity. Tells the coach their training age in it, so load and skill work start at the right level."
          },
          {
            "key": "ride_surface",
            "type": "choice_list",
            "label": "Where you ride",
            "options": [
              {
                "value": "road",
                "label": "Road"
              },
              {
                "value": "indoor_trainer",
                "label": "Indoor trainer"
              },
              {
                "value": "gravel",
                "label": "Gravel"
              },
              {
                "value": "mountain_bike",
                "label": "Mountain bike"
              }
            ],
            "appliesTo": [
              "ride"
            ],
            "meaning": "Where the athlete rides. Shapes which ride sessions are realistic (indoor trainer sessions, gravel or mountain bike skills, road endurance)."
          },
          {
            "key": "pool_length",
            "type": "choice",
            "label": "Where you swim",
            "options": [
              {
                "value": "25m",
                "label": "25 m pool"
              },
              {
                "value": "50m",
                "label": "50 m pool"
              },
              {
                "value": "open_water",
                "label": "Open water"
              }
            ],
            "appliesTo": [
              "swim"
            ],
            "meaning": "The pool the athlete swims in, or open water. Swim sets are written in lengths that fit it, and open water means sighting and continuous swims."
          },
          {
            "key": "custom_sport",
            "type": "text",
            "label": "Named by the athlete",
            "appliesTo": [
              "other",
              "sport"
            ],
            "meaning": "The name the athlete typed for an activity or team sport that is not in the list. Tells the coach what it really is."
          },
          {
            "key": "sport_id",
            "type": "choice",
            "label": "Which sport",
            "options": [
              {
                "value": "afl",
                "label": "AFL"
              },
              {
                "value": "soccer",
                "label": "Soccer/Football"
              },
              {
                "value": "rugby_league",
                "label": "Rugby league"
              },
              {
                "value": "rugby_union",
                "label": "Rugby union"
              },
              {
                "value": "netball",
                "label": "Netball"
              },
              {
                "value": "cricket",
                "label": "Cricket"
              },
              {
                "value": "basketball",
                "label": "Basketball"
              },
              {
                "value": "gaelic_football",
                "label": "Gaelic football"
              },
              {
                "value": "field_hockey",
                "label": "Field hockey"
              },
              {
                "value": "ice_hockey",
                "label": "Ice hockey"
              },
              {
                "value": "american_football",
                "label": "American football"
              },
              {
                "value": "baseball",
                "label": "Baseball"
              },
              {
                "value": "tennis",
                "label": "Tennis"
              },
              {
                "value": "other",
                "label": "Other"
              }
            ],
            "appliesTo": [
              "sport"
            ],
            "meaning": "Which team sport the athlete plays. Sets the demands the plan prepares for (running load, contact, power, prehab)."
          },
          {
            "key": "season",
            "type": "choice",
            "label": "Are you playing matches at the moment?",
            "options": [
              {
                "value": "in_season",
                "label": "Yes, in season"
              },
              {
                "value": "off_season",
                "label": "No, off season"
              }
            ],
            "appliesTo": [
              "sport"
            ],
            "meaning": "Whether the sport is in season or off season. In season the plan protects match freshness, off season it builds."
          },
          {
            "key": "match_days",
            "type": "choice_list",
            "label": "Match day",
            "options": [
              {
                "value": "mon",
                "label": "Mon"
              },
              {
                "value": "tue",
                "label": "Tue"
              },
              {
                "value": "wed",
                "label": "Wed"
              },
              {
                "value": "thu",
                "label": "Thu"
              },
              {
                "value": "fri",
                "label": "Fri"
              },
              {
                "value": "sat",
                "label": "Sat"
              },
              {
                "value": "sun",
                "label": "Sun"
              }
            ],
            "appliesTo": [
              "sport"
            ],
            "meaning": "The days the athlete plays matches. The plan keeps those days clear and eases off the day before."
          },
          {
            "key": "training_days",
            "type": "choice_list",
            "label": "Team training days",
            "options": [
              {
                "value": "mon",
                "label": "Mon"
              },
              {
                "value": "tue",
                "label": "Tue"
              },
              {
                "value": "wed",
                "label": "Wed"
              },
              {
                "value": "thu",
                "label": "Thu"
              },
              {
                "value": "fri",
                "label": "Fri"
              },
              {
                "value": "sat",
                "label": "Sat"
              },
              {
                "value": "sun",
                "label": "Sun"
              }
            ],
            "appliesTo": [
              "sport"
            ],
            "meaning": "The days the team trains. They count as sessions already done, so the plan fits around them."
          }
        ]
      }
    ],
    "meaning": "Everything the athlete does, used to do or wants to start, one row each, with how often and the details that matter. The picture of their training life the plan is built on."
  },
  {
    "key": "current_training_raw",
    "step": "where_youre_at",
    "target": "freeText",
    "type": "text_prompt",
    "label": "Your training now, in your own words",
    "meaning": "What the athlete does in a normal week, in their own words, and any program they brought in. The coach starts from here."
  },
  {
    "key": "bests",
    "step": "where_youre_at",
    "target": "answers",
    "type": "repeatable_text_list",
    "answerShape": "best_rows",
    "label": "Bests",
    "rowFields": [
      {
        "key": "benchmark_id",
        "type": "text",
        "label": "Best",
        "meaning": "Which best this is: a benchmark id from the catalogue (5k_run, squat_1rm), or one made from the name the athlete gave."
      },
      {
        "key": "value",
        "type": "number",
        "label": "Value",
        "meaning": "The result, stored metric in the unit beside it (seconds for a time, kilograms for a lift). Sets paces, loads and how far the goal is."
      },
      {
        "key": "unit",
        "type": "choice",
        "label": "Unit",
        "options": [
          {
            "value": "sec",
            "label": "Time"
          },
          {
            "value": "kg",
            "label": "Weight"
          },
          {
            "value": "watts",
            "label": "Power"
          },
          {
            "value": "reps",
            "label": "Reps"
          },
          {
            "value": "m",
            "label": "Metres"
          },
          {
            "value": "km",
            "label": "Kilometres"
          }
        ],
        "meaning": "What the value is measured in, so the coach reads the number correctly."
      },
      {
        "key": "date",
        "type": "iso_date",
        "label": "When",
        "meaning": "About when the best was set. A recent best is current fitness, an old one is history."
      },
      {
        "key": "title",
        "type": "text",
        "label": "Named by the athlete",
        "meaning": "The name the athlete gave a best that is not in the catalogue. Tells the coach what was measured."
      },
      {
        "key": "improvement_direction",
        "type": "choice",
        "label": "Which way is better",
        "options": [
          {
            "value": "higher",
            "label": "Higher is better"
          },
          {
            "value": "lower",
            "label": "Lower is better"
          }
        ],
        "meaning": "For a best the athlete named: whether a higher or a lower number is an improvement."
      },
      {
        "key": "inputs",
        "type": "map",
        "label": "How it was entered",
        "meaning": "What the athlete typed to give this best, kept so the value can be checked.",
        "fields": [
          {
            "key": "when",
            "type": "choice",
            "label": "When",
            "options": [
              {
                "value": "this_week",
                "label": "This week"
              },
              {
                "value": "this_month",
                "label": "This month"
              },
              {
                "value": "this_year",
                "label": "This year"
              },
              {
                "value": "older",
                "label": "Older"
              }
            ],
            "meaning": "How long ago the athlete says the best was set. Tells the coach whether it is current fitness."
          },
          {
            "key": "activity",
            "type": "option_value",
            "label": "Activity",
            "meaning": "The activity a best the athlete named belongs to."
          },
          {
            "key": "weight_kg",
            "type": "number",
            "label": "Weight lifted (kg)",
            "meaning": "The weight of the set the athlete entered for a lift, in kilograms."
          },
          {
            "key": "reps",
            "type": "number",
            "label": "Reps",
            "meaning": "How many reps the athlete did at that weight."
          },
          {
            "key": "method",
            "type": "choice",
            "label": "Estimate method",
            "options": [
              {
                "value": "epley",
                "label": "Epley estimate"
              }
            ],
            "meaning": "Says the one rep max was estimated from a set of several reps, so the coach treats it as an estimate."
          }
        ]
      }
    ],
    "meaning": "The athlete's best results (a 5 km time, a squat, a best they named). Where their fitness really is, so paces and loads start right."
  },
  {
    "key": "preferred_day_parts",
    "step": "your_week",
    "target": "answers",
    "type": "day_time_grid",
    "answerShape": "day_parts_map",
    "label": "Preferred training days and times",
    "options": [
      {
        "value": "morning",
        "label": "Morning"
      },
      {
        "value": "evening",
        "label": "Evening"
      }
    ],
    "days": [
      "mon",
      "tue",
      "wed",
      "thu",
      "fri",
      "sat",
      "sun"
    ],
    "meaning": "Which days do not work and when the athlete likes to train. A day with an empty list is a day off the plan never uses, a day with parts is a preferred time, and a day left out has no preference."
  },
  {
    "key": "sessions_per_week",
    "step": "your_week",
    "target": "answers",
    "type": "number_card",
    "label": "Sessions a week",
    "meaning": "How many sessions a week the athlete wants in total. A pinned number the plan keeps to."
  },
  {
    "key": "sessions_per_week_auto",
    "step": "your_week",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "valueType": "bool",
    "label": "Who sets sessions a week",
    "options": [
      {
        "value": true,
        "label": "Coach decides"
      },
      {
        "value": false,
        "label": "Athlete set the number"
      }
    ],
    "meaning": "True means the athlete left the number of sessions to the coach. False means they pinned the number in sessions_per_week."
  },
  {
    "key": "preferred_strength_minutes",
    "step": "your_week",
    "target": "answers",
    "type": "number_card",
    "label": "Minutes for a gym session",
    "meaning": "How long the athlete wants a session to be, in minutes. The plan keeps sessions to this length."
  },
  {
    "key": "preferred_cardio_minutes",
    "step": "your_week",
    "target": "answers",
    "type": "number_card",
    "label": "Minutes for a cardio session",
    "meaning": "How long the athlete wants a cardio session to be, in minutes, carried from the profile into a re-run. A target_minutes_per_session on an activities row is the answer for that one activity."
  },
  {
    "key": "duration_weeks",
    "step": "your_week",
    "target": "answers",
    "type": "number_card",
    "label": "Plan length in weeks",
    "meaning": "How many weeks long the athlete pinned their plan on an earlier run, carried from the profile into a re-run. Absent means the coach decides the length."
  },
  {
    "key": "training_environment",
    "step": "place_and_kit",
    "target": "answers",
    "type": "card_picker",
    "selection": "multi",
    "answerShape": "places",
    "label": "Training place",
    "options": [
      {
        "value": "gym",
        "label": "Full gym"
      },
      {
        "value": "home",
        "label": "Home gym"
      },
      {
        "value": "outdoor",
        "label": "Outdoors"
      },
      {
        "value": "pool",
        "label": "Pool"
      }
    ],
    "meaning": "Where the athlete trains. One place is stored as its value, several as a places list. Sessions are written for the places they really have."
  },
  {
    "key": "equipment",
    "step": "place_and_kit",
    "target": "answers",
    "type": "choice_chips",
    "selection": "multi",
    "label": "Available equipment",
    "options": [
      {
        "value": "barbell",
        "label": "Barbell"
      },
      {
        "value": "rack",
        "label": "Squat Rack"
      },
      {
        "value": "dumbbells",
        "label": "Dumbbells"
      },
      {
        "value": "kettlebells",
        "label": "Kettlebells"
      },
      {
        "value": "cable_machine",
        "label": "Cable Machine"
      },
      {
        "value": "machines",
        "label": "Weight Machines"
      },
      {
        "value": "pullup_bar",
        "label": "Pull-Up Bar"
      },
      {
        "value": "bench",
        "label": "Bench"
      },
      {
        "value": "rig",
        "label": "Rig/Pull-Up Station"
      },
      {
        "value": "rings",
        "label": "Gymnastic Rings"
      },
      {
        "value": "plyo_box",
        "label": "Plyo Box"
      },
      {
        "value": "wall_ball",
        "label": "Wall Ball"
      },
      {
        "value": "rope_climb",
        "label": "Climbing Rope"
      },
      {
        "value": "rower",
        "label": "Rowing Machine"
      },
      {
        "value": "assault_bike",
        "label": "Assault Bike"
      },
      {
        "value": "ski_erg",
        "label": "Ski Erg"
      },
      {
        "value": "bike",
        "label": "Stationary Bike"
      },
      {
        "value": "pool",
        "label": "Pool Access"
      },
      {
        "value": "swim_fins",
        "label": "Fins"
      },
      {
        "value": "swim_paddles",
        "label": "Paddles"
      },
      {
        "value": "pull_buoy",
        "label": "Pull Buoy"
      },
      {
        "value": "swim_snorkel",
        "label": "Snorkel"
      },
      {
        "value": "kickboard",
        "label": "Kickboard"
      },
      {
        "value": "gps_watch",
        "label": "GPS Watch"
      },
      {
        "value": "hr_monitor",
        "label": "HR Monitor"
      },
      {
        "value": "treadmill",
        "label": "Treadmill"
      },
      {
        "value": "bands",
        "label": "Resistance Bands"
      },
      {
        "value": "foam_roller",
        "label": "Foam Roller"
      },
      {
        "value": "yoga_mat",
        "label": "Yoga Mat"
      },
      {
        "value": "sled",
        "label": "Sled (Push/Pull)"
      },
      {
        "value": "sandbag",
        "label": "Sandbag"
      },
      {
        "value": "farmers_handles",
        "label": "Farmer's Carry Handles"
      },
      {
        "value": "jump_rope",
        "label": "Jump Rope"
      }
    ],
    "meaning": "The kit the athlete changed by hand. Sessions only use equipment they have. Absent means the starter kit for their places."
  },
  {
    "key": "pool_length_meters",
    "step": "place_and_kit",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "valueType": "number",
    "label": "Pool length",
    "options": [
      {
        "value": 25,
        "label": "25 m"
      },
      {
        "value": 50,
        "label": "50 m"
      }
    ],
    "meaning": "The length of the pool the athlete swims in, in metres. Swim sets are written in lengths that fit it."
  },
  {
    "key": "has_injuries",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "Do you have any current injuries or areas to work around?",
    "required": true,
    "options": [
      {
        "value": "no",
        "label": "No current injuries"
      },
      {
        "value": "yes",
        "label": "Yes, something to work around"
      }
    ],
    "meaning": "Whether the athlete has an injury or sore area right now. The one safety answer every plan needs."
  },
  {
    "key": "injury_areas",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "multi",
    "label": "Affected areas",
    "options": [
      {
        "value": "knee",
        "label": "Knee"
      },
      {
        "value": "back",
        "label": "Back"
      },
      {
        "value": "shoulder",
        "label": "Shoulder"
      },
      {
        "value": "hip",
        "label": "Hip"
      },
      {
        "value": "leg",
        "label": "Leg"
      },
      {
        "value": "ankle_foot",
        "label": "Ankle, foot"
      },
      {
        "value": "wrist",
        "label": "Wrist"
      },
      {
        "value": "other",
        "label": "Other"
      }
    ],
    "legacyValues": [
      "lower_back"
    ],
    "meaning": "The body areas to work around. Sessions avoid loading them and add gentle work to help."
  },
  {
    "key": "injury_notes_raw",
    "step": "about_you",
    "target": "freeText",
    "type": "text_prompt",
    "label": "Injury details",
    "meaning": "The injury in the athlete's own words: what it is, what hurts and what helps. The detail the coach works around."
  },
  {
    "key": "birth_year",
    "step": "about_you",
    "target": "answers",
    "type": "birth_year_picker",
    "label": "Year born",
    "meaning": "The year the athlete was born. Their age shapes recovery time and how fast load builds."
  },
  {
    "key": "gender",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "Gender",
    "options": [
      {
        "value": "female",
        "label": "Female"
      },
      {
        "value": "male",
        "label": "Male"
      },
      {
        "value": "non_binary",
        "label": "Non-binary"
      },
      {
        "value": "prefer_not_to_say",
        "label": "Prefer not to say"
      }
    ],
    "meaning": "How the athlete describes their gender. Used for fair comparisons and estimates, never to limit training."
  },
  {
    "key": "is_pregnant",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "Are you pregnant?",
    "options": [
      {
        "value": "no",
        "label": "No"
      },
      {
        "value": "yes",
        "label": "Yes"
      }
    ],
    "meaning": "Whether the athlete is pregnant. Training is adapted to be safe. Absent means not told, never no."
  },
  {
    "key": "pregnancy_trimester",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "Which trimester?",
    "options": [
      {
        "value": "1st",
        "label": "1st trimester"
      },
      {
        "value": "2nd",
        "label": "2nd trimester"
      },
      {
        "value": "3rd",
        "label": "3rd trimester"
      },
      {
        "value": "postpartum",
        "label": "Postpartum"
      }
    ],
    "legacyValues": [
      "1",
      "2",
      "3"
    ],
    "meaning": "The stage of pregnancy, or postpartum. Sets which movements and intensities are safe right now."
  },
  {
    "key": "height_cm",
    "step": "about_you",
    "target": "answers",
    "type": "number_card",
    "label": "Height (cm)",
    "meaning": "The athlete's height in centimetres. Used for body estimates."
  },
  {
    "key": "preferred_units",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "Units",
    "options": [
      {
        "value": "metric",
        "label": "Metric"
      },
      {
        "value": "imperial",
        "label": "Imperial"
      }
    ],
    "meaning": "The units the athlete reads numbers in, carried from the profile when the intake opens (metric when the profile has none). Answers are still stored metric; this only sets how numbers are shown."
  },
  {
    "key": "weight_kg",
    "step": "about_you",
    "target": "answers",
    "type": "number_card",
    "label": "Weight (kg)",
    "meaning": "The athlete's body weight in kilograms. Used for relative strength and load estimates."
  },
  {
    "key": "open_context_raw",
    "step": "about_you",
    "target": "freeText",
    "type": "text_prompt",
    "label": "Anything else your coach should know?",
    "meaning": "Anything else the athlete wants the coach to know, in their own words. Read it as context for every decision."
  },
  {
    "key": "baseline_adherence",
    "step": "about_you",
    "target": "answers",
    "type": "choice_chips",
    "selection": "single",
    "label": "How closely should the plan follow your program?",
    "options": [
      {
        "value": "mirror",
        "label": "Keep it close"
      },
      {
        "value": "guide",
        "label": "Use it as a guide"
      },
      {
        "value": "fresh",
        "label": "Start fresh"
      }
    ],
    "meaning": "How closely the plan should follow a program the athlete brought in: keep it close, use it as a guide, or start fresh."
  },
  {
    "key": "coach_followup",
    "step": "about_you",
    "target": "freeText",
    "type": "text_prompt",
    "label": "Coach follow-up questions",
    "dynamic": true,
    "keyPrefix": "coach_followup_",
    "meaning": "A family of answers, one for each follow-up question the coach asked at the finish. Each is stored as free text under coach_followup_ plus the question key, as the question and the answer together (Q: ... A: ...). The same answer is also kept in answers under the question key alone. Read each one as a direct answer to that question."
  }
];
