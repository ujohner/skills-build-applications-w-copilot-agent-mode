import { Activity, Team, User, Workout } from '../models/index.js';
import mongoose from 'mongoose';

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!input || typeof input !== 'object') {
    throw Object.assign(new Error('Invalid activity input'), { status: 400 });
  }
  const { userId, teamId, type, minutes } = input as {
    userId?: unknown;
    teamId?: unknown;
    type?: unknown;
    minutes?: unknown;
  };
  if (
    typeof userId !== 'string' ||
    typeof teamId !== 'string' ||
    typeof type !== 'string' ||
    type.trim() === '' ||
    typeof minutes !== 'number' ||
    !Number.isFinite(minutes) ||
    minutes < 1 ||
    !mongoose.isValidObjectId(userId) ||
    !mongoose.isValidObjectId(teamId)
  ) {
    throw Object.assign(new Error('Invalid activity input'), { status: 400 });
  }
  const [user, team] = await Promise.all([User.findById(userId), Team.findById(teamId)]);
  if (!user || !team) {
    throw Object.assign(new Error('User or team not found'), { status: 404 });
  }
  if (!user.team || user.team.toString() !== team._id.toString()) {
    throw Object.assign(new Error('User is not a member of the team'), { status: 400 });
  }
  return Activity.create({
    user: user._id,
    team: team._id,
    type: type.trim(),
    minutes,
    points: minutes,
    occurredAt: new Date(),
  });
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!input || typeof input !== 'object') {
    throw Object.assign(new Error('Team name is required'), { status: 400 });
  }
  const { name, mascot, members } = input as { name?: unknown; mascot?: unknown; members?: unknown };
  if (typeof name !== 'string' || name.trim() === '') {
    throw Object.assign(new Error('Team name is required'), { status: 400 });
  }
  if (typeof mascot !== 'string' || mascot.trim() === '') {
    throw Object.assign(new Error('Team mascot is required'), { status: 400 });
  }
  let memberIds: mongoose.Types.ObjectId[] = [];
  if (members !== undefined) {
    if (!Array.isArray(members) || members.some((member) => typeof member !== 'string' || !mongoose.isValidObjectId(member))) {
      throw Object.assign(new Error('Invalid team members'), { status: 400 });
    }
    memberIds = members.map((member) => new mongoose.Types.ObjectId(member));
    const existingMembers = await User.find({ _id: { $in: memberIds } }).select('_id').lean();
    if (existingMembers.length !== memberIds.length) {
      throw Object.assign(new Error('One or more team members not found'), { status: 404 });
    }
  }
  const team = await Team.create({ name: name.trim(), mascot: mascot.trim(), members: memberIds });
  if (memberIds.length > 0) {
    await Promise.all([
      User.updateMany({ _id: { $in: memberIds } }, { $set: { team: team._id } }),
      Team.updateMany({ _id: { $ne: team._id } }, { $pull: { members: { $in: memberIds } } }),
    ]);
  }
  return team;
}

export async function getLeaderboard() {
  const totals = await Activity.aggregate([
    { $group: { _id: '$team', totalPoints: { $sum: '$points' } } },
    { $sort: { totalPoints: -1, _id: 1 } },
  ]);
  const teams = await Team.find({ _id: { $in: totals.map((entry) => entry._id) } }).lean();
  const teamNames = new Map(teams.map((team) => [team._id.toString(), team.name]));
  const ranked = totals
    .map((entry) => ({
      teamName: teamNames.get(entry._id.toString()) ?? 'Unknown team',
      totalPoints: entry.totalPoints,
      rank: 0,
    }))
    .sort((a, b) => b.totalPoints - a.totalPoints || a.teamName.localeCompare(b.teamName));
  let previousPoints: number | undefined;
  let previousRank = 0;
  return ranked.map((entry, index) => {
    if (entry.totalPoints !== previousPoints) {
      previousRank = index + 1;
      previousPoints = entry.totalPoints;
    }
    return { ...entry, rank: previousRank };
  });
}

export async function suggestWorkouts(userEmail: string) {
  const user = await User.findOne({ email: decodeURIComponent(userEmail) });
  if (!user) {
    throw Object.assign(new Error('User not found'), { status: 404 });
  }
  const recentActivities = await Activity.find({ user: user._id }).sort({ occurredAt: -1 }).limit(5).lean();
  const typeCounts = new Map<string, number>();
  for (const activity of recentActivities) {
    typeCounts.set(activity.type, (typeCounts.get(activity.type) ?? 0) + 1);
  }
  const preferredType = [...typeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  let focus = user.fitnessGoal;
  if (preferredType === 'run') focus = 'endurance';
  if (preferredType === 'strength') focus = 'strength';
  if (preferredType === 'cycle') focus = 'endurance';
  const workout = await Workout.findOne({ focus }).sort({ title: 1 });
  const suggestions = workout ? [workout] : [];
  return suggestions.map((item) => ({
    ...item.toObject(),
    reason: preferredType
      ? `Recommended for ${preferredType} activity and your ${focus} goal`
      : `Recommended for your ${focus} goal`,
  }));
}

export { User };
