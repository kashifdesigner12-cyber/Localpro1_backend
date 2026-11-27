import mongoose from "mongoose";
import Attendance from "../models/Attendance.js";
import WorkspaceSettings from "../models/WorkspaceSettings.js";
import { createNotification } from "./notificationService.js";

export const getTodayDate = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const getDistanceInMeters = (lat1, lon1, lat2, lon2) => {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return (
    earthRadiusMeters *
    2 *
    Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  );
};

const createServiceError = (message, status = 400) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const verifyAttendanceLocation = async (latitude, longitude) => {
  const bypassGps =
    String(process.env.ALLOW_ATTENDANCE_WITHOUT_GPS || "")
      .trim()
      .toLowerCase() === "true";

  if (bypassGps) {
    return;
  }

  const strictGpsRequired =
    String(process.env.STRICT_GPS_REQUIRED || "")
      .trim()
      .toLowerCase() === "true";

  const hasLatitude = latitude !== null && latitude !== undefined;
  const hasLongitude = longitude !== null && longitude !== undefined;

  if (!hasLatitude && !hasLongitude) {
    if (strictGpsRequired) {
      throw createServiceError(
        "Location permission is required. Allow location access and try again.",
        400
      );
    }
    return;
  }

  if (hasLatitude !== hasLongitude) {
    throw createServiceError(
      "Valid latitude and longitude must be provided together.",
      400
    );
  }

  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw createServiceError(
      "Valid latitude and longitude must be provided together.",
      400
    );
  }

  const rawLat = process.env.OFFICE_LATITUDE?.trim();
  const rawLng = process.env.OFFICE_LONGITUDE?.trim();

  if (!rawLat && !rawLng) {
    return;
  }

  const officeLatitude = Number(rawLat);
  const officeLongitude = Number(rawLng);
  const radius = Number(process.env.OFFICE_RADIUS_METERS || 100);

  if (
    !rawLat ||
    !rawLng ||
    !Number.isFinite(officeLatitude) ||
    !Number.isFinite(officeLongitude) ||
    officeLatitude < -90 ||
    officeLatitude > 90 ||
    officeLongitude < -180 ||
    officeLongitude > 180
  ) {
    throw createServiceError(
      "Office GPS location is not configured correctly in .env.",
      500
    );
  }

  if (!Number.isFinite(radius) || radius < 10 || radius > 10000) {
    throw createServiceError(
      "OFFICE_RADIUS_METERS must be between 10 and 10000.",
      500
    );
  }

  const distance = getDistanceInMeters(
    latitude,
    longitude,
    officeLatitude,
    officeLongitude
  );

  if (distance > radius) {
    throw createServiceError(
      `Attendance is allowed only within ${radius} meters of the office. You are approximately ${Math.round(distance)} meters away.`,
      403
    );
  }
};

const getTimeInMinutes = (date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(
    parts.find((part) => part.type === "minute")?.value
  );

  return hour * 60 + minute;
};

const getAttendanceStatus = async (checkInTime) => {
  const settings = await WorkspaceSettings.findOne()
    .select("workStart lateGracePeriod")
    .lean();

  const workStart = settings?.workStart || "09:00";
  const gracePeriod = Number(settings?.lateGracePeriod ?? 10);
  const [hours, minutes] = workStart.split(":").map(Number);

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    !Number.isFinite(gracePeriod) ||
    gracePeriod < 0
  ) {
    throw createServiceError("Workspace attendance settings are invalid.", 500);
  }

  const allowedStartMinutes = hours * 60 + minutes + gracePeriod;
  const actualCheckInMinutes = getTimeInMinutes(checkInTime);

  return actualCheckInMinutes > allowedStartMinutes ? "late" : "present";
};

export const checkInUser = async ({
  userId,
  latitude = null,
  longitude = null,
  createdBy = userId,
}) => {
  if (!mongoose.isValidObjectId(userId)) {
    throw createServiceError("Invalid user ID.", 400);
  }

  await verifyAttendanceLocation(latitude, longitude);

  const date = getTodayDate();
  const checkInTime = new Date();
  const status = await getAttendanceStatus(checkInTime);

  try {
    const attendance = await Attendance.findOneAndUpdate(
      {
        user: userId,
        date,
        checkIn: null,
      },
      {
        $set: {
          checkIn: checkInTime,
          checkInLocation: { latitude, longitude },
          status,
          createdBy,
        },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      }
    ).lean();

    return attendance;
  } catch (error) {
    if (error.code === 11000) {
      const existing = await Attendance.findOne({ user: userId, date })
        .select("_id checkIn checkOut status")
        .lean();

      if (existing?.checkIn) {
        throw createServiceError("You have already checked in today.", 409);
      }

      throw createServiceError("Attendance already exists for today.", 409);
    }

    throw error;
  }
};

export const checkOutUser = async ({
  userId,
  latitude = null,
  longitude = null,
}) => {
  if (!mongoose.isValidObjectId(userId)) {
    throw createServiceError("Invalid user ID.", 400);
  }

  await verifyAttendanceLocation(latitude, longitude);

  const date = getTodayDate();
  const checkOutTime = new Date();

  const attendance = await Attendance.findOneAndUpdate(
    {
      user: userId,
      date,
      checkIn: { $ne: null },
      checkOut: null,
    },
    {
      $set: {
        checkOut: checkOutTime,
        checkOutLocation: { latitude, longitude },
      },
    },
    {
      new: true,
    }
  );

  if (attendance) {
    const hoursWorked =
      (new Date(attendance.checkOut).getTime() - new Date(attendance.checkIn).getTime()) /
      (1000 * 60 * 60);

    if (hoursWorked < 4 && attendance.status !== "leave") {
      attendance.status = "half_day";
      await attendance.save();
    }

    return attendance.toObject ? attendance.toObject() : attendance;
  }

  const existing = await Attendance.findOne({ user: userId, date })
    .select("_id checkIn checkOut")
    .lean();

  if (!existing?.checkIn) {
    throw createServiceError("You must check in before checking out.", 400);
  }

  if (existing.checkOut) {
    throw createServiceError("You have already checked out today.", 409);
  }

  throw createServiceError("Unable to complete checkout. Please try again.", 400);
};

export const getUserAttendance = async ({
  userId,
  startDate,
  endDate,
  limit = 100,
}) => {
  if (!mongoose.isValidObjectId(userId)) {
    throw createServiceError("Invalid user ID.", 400);
  }

  const filter = { user: userId };

  if (startDate || endDate) {
    filter.date = {};

    if (startDate) filter.date.$gte = startDate;
    if (endDate) filter.date.$lte = endDate;
  }

  const safeLimit = Math.min(
    Math.max(Number.parseInt(limit, 10) || 100, 1),
    200
  );

  return Attendance.find(filter)
    .sort({ date: -1 })
    .limit(safeLimit)
    .lean();
};

export const notifyAttendanceEvent = async ({
  recipient,
  sender = null,
  title,
  message,
}) =>
  createNotification({
    recipient,
    sender,
    title,
    message,
    type: "attendance",
  });