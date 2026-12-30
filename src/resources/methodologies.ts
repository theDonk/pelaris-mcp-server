/**
 * MCP Resource: pelaris://sports/methodologies
 *
 * Static data: list of sports with their available training methodologies.
 * The methods in the Pelaris app, by the app's own ids (33 across 9 sport categories).
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const SPORT_METHODOLOGIES = {
  sports: [
    {
      sport: "Strength",
      methodologies: [
        { id: "5_3_1", name: "5/3/1 (Wendler)", focus: "Four-week cycles of submaximal work on the core lifts" },
        { id: "dup", name: "Daily Undulating Periodization", focus: "Rep ranges change across the week to manage fatigue" },
        { id: "gvt", name: "German Volume Training", focus: "High-volume hypertrophy, 10 sets of 10" },
        { id: "linear_progression", name: "Linear Progression", focus: "Steady progressive overload, session to session" },
        { id: "oly_weightlifting", name: "Olympic Weightlifting", focus: "Technique first for the snatch and the clean and jerk" },
        { id: "phul", name: "PHUL", focus: "Power and hypertrophy, upper and lower, four days" },
        { id: "powerbuilding", name: "Powerbuilding", focus: "Heavy compound work with hypertrophy volume" },
      ],
    },
    {
      sport: "Running",
      methodologies: [
        { id: "daniels_vdot", name: "Daniels VDOT Running", focus: "Training paces taken from race performance" },
        { id: "galloway_method", name: "Run-Walk-Run (Galloway)", focus: "Run and walk intervals to manage fatigue and go further" },
        { id: "hal_higdon", name: "Hal Higdon Method", focus: "Flexible, accessible plans at every distance" },
        { id: "hanson_method", name: "Hanson Marathon Method", focus: "Cumulative fatigue: learning to run on tired legs" },
        { id: "maffetone", name: "MAF Method", focus: "Aerobic base built by heart rate" },
        { id: "pfitzinger", name: "Pfitzinger Method", focus: "Lactate threshold emphasis for the half marathon and marathon" },
        { id: "polarized_80_20", name: "Polarized (80/20)", focus: "80% easy, 20% hard" },
        { id: "tempo_threshold", name: "Tempo/Threshold", focus: "Sustained efforts near lactate threshold pace" },
      ],
    },
    {
      sport: "Swimming",
      methodologies: [
        { id: "usrpt", name: "Ultra-Short Race Pace Training", focus: "Race-pace repeats, stopped when the pace goes" },
        { id: "total_immersion", name: "Total Immersion", focus: "Technique first: reduce drag before adding power" },
        { id: "swim_smooth", name: "Swim Smooth", focus: "Stroke work matched to swim type, with threshold fitness" },
      ],
    },
    {
      sport: "Cycling",
      methodologies: [
        { id: "coggan_zones", name: "Coggan Power Zones", focus: "Seven power zones set from FTP" },
        { id: "polarised_cycling", name: "Polarised Cycling", focus: "Mostly easy, some very hard, little in between" },
        { id: "sweet_spot_base", name: "Sweet Spot Training", focus: "Work at 88 to 94% of FTP" },
        { id: "traditional_base", name: "Traditional Base Building", focus: "High-volume Zone 2 for a deep aerobic base" },
      ],
    },
    {
      sport: "Triathlon",
      methodologies: [
        { id: "fitzgerald_80_20_tri", name: "80/20 Triathlon", focus: "Polarised intensity across swim, bike and run" },
        { id: "friel_periodised", name: "Friel Periodised Triathlon", focus: "Base, build, peak and race phases across the year" },
        { id: "ironman_70_3", name: "Ironman 70.3 Training", focus: "Preparation for the 70.3 distance" },
        { id: "ironman_full", name: "Ironman Full Distance", focus: "Preparation for the full distance" },
        { id: "trainerroad_tri", name: "TrainerRoad Triathlon", focus: "Plans anchored to power and pace" },
        { id: "tri_brick", name: "Triathlon Brick Focus", focus: "Conditioning for running off the bike" },
      ],
    },
    {
      sport: "Hybrid",
      methodologies: [
        { id: "tactical_barbell", name: "Tactical Barbell", focus: "Submaximal strength alongside conditioning" },
        { id: "viada_hybrid", name: "Viada Hybrid", focus: "Strength and endurance trained together, balanced by stress" },
      ],
    },
    {
      sport: "HYROX",
      methodologies: [
        { id: "hyrox_race_prep", name: "Hyrox Race Prep", focus: "Running and functional stations, trained together" },
      ],
    },
    {
      sport: "CrossFit",
      methodologies: [
        { id: "crossfit_competitor", name: "CrossFit Competitor", focus: "Varied, high-intensity functional training for competition" },
      ],
    },
    {
      sport: "General Fitness",
      methodologies: [
        { id: "general_fitness", name: "General Fitness", focus: "Strength and cardio balanced for overall fitness" },
      ],
    },
  ],
  totalMethodologies: 33,
  note: "Each methodology includes enriched training data: session distributions, deload protocols, and key constraints used during program generation.",
};

export function registerMethodologiesResource(server: McpServer): void {
  server.resource(
    "sports-methodologies",
    "pelaris://sports/methodologies",
    {
      description: "Complete list of supported sports and their training methodologies. Use this to understand which training approaches are available and what each one focuses on.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: "pelaris://sports/methodologies",
          mimeType: "application/json",
          text: JSON.stringify(SPORT_METHODOLOGIES, null, 2),
        },
      ],
    }),
  );
}
