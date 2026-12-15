import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";
import { PerformanceTrajectoryChart } from "@/components/analytics/performance-chart";

describe("PerformanceTrajectoryChart", () => {
  it("renders empty state when no graded assessments exist", () => {
    render(<PerformanceTrajectoryChart history={[]} />);
    expect(
      screen.getByText(/No graded assessments available yet/i),
    ).toBeInTheDocument();
  });

  it("renders SVG chart and normalized percentage badges for graded assessments", () => {
    render(
      <PerformanceTrajectoryChart
        history={[
          {
            assessment_id: "a1",
            name: "Unit Test 1",
            subject: "Physics",
            date: "2026-05-10",
            status: "present",
            marks_obtained: 12,
            max_marks: 20,
            normalized_pct: 60,
            difficulty_level: "standard",
          },
          {
            assessment_id: "a2",
            name: "Midterm",
            subject: "Physics",
            date: "2026-07-10",
            status: "present",
            marks_obtained: 90,
            max_marks: 100,
            normalized_pct: 90,
            difficulty_level: "standard",
          },
        ]}
      />,
    );
    expect(
      screen.getByRole("img", { name: /Historical Academic Trajectory Chart/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Unit Test 1 \(Physics\): 60%/i)).toBeInTheDocument();
    expect(screen.getByText(/Midterm \(Physics\): 90%/i)).toBeInTheDocument();
  });
});
