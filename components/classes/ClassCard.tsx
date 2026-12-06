import React, { useState } from 'react';
import { supabaseService } from '../../services/supabaseService';
import { gasService } from '../../services/googleAppsScript';
import { printFirstDaySignInSheet } from '../../utils/printSignInSheet';

interface ClassCardProps {
  classOffering: any;
  linkedShowcase?: any | null;
  onManage: () => void;
  onSetupShowcase?: () => void;
  onDelete?: () => void;
}

export const ClassCard: React.FC<ClassCardProps> = ({ classOffering, linkedShowcase, onManage, onSetupShowcase, onDelete }) => {
  const [isPrinting, setIsPrinting] = useState(false);

  const handlePrintSignIn = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsPrinting(true);
    try {
      let students: any[] = [];
      // 1. Try Supabase first
      const sbRes = await supabaseService.getEnrolledStudents(classOffering.OfferingID);
      if (sbRes.success && sbRes.data && sbRes.data.length > 0) {
        students = sbRes.data;
      } else {
        // 2. Fall back to Google Sheets / gasService
        const gasRes = await gasService.getEnrolledStudents(classOffering.OfferingID);
        if (gasRes.success && gasRes.data) {
          students = gasRes.data;
        }
      }
      printFirstDaySignInSheet(classOffering, students);
    } catch (err) {
      console.error('Failed to print sign-in sheet:', err);
      // Even if fetch fails, print the sheet with header and blank lines
      printFirstDaySignInSheet(classOffering, []);
    } finally {
      setIsPrinting(false);
    }
  };
  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'upcoming':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      case 'in progress':
      case 'open':
        return 'bg-green-100 text-green-800 border-green-200';
      case 'completed':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'cancelled':
        return 'bg-red-100 text-red-800 border-red-200';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return 'TBD';
    try {
      const raw = String(dateString).slice(0, 10);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
        ? new Date(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)) - 1, Number(raw.slice(8, 10)))
        : new Date(dateString);
      return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });
    } catch {
      return dateString;
    }
  };

  const enrollmentPercentage = classOffering.MaxStudents 
    ? (classOffering.EnrolledCount / classOffering.MaxStudents) * 100 
    : 0;

  return (
    <div
      onClick={onManage}
      className="bg-white rounded-lg shadow-sm border border-gray-200 p-5 hover:shadow-md transition-all cursor-pointer group"
    >
      {/* Header */}
      <div className="flex items-start justify-between mb-3">
        <div className="flex-1">
          <h3 className="text-lg font-bold text-gray-900 group-hover:text-primary-600 transition-colors">
            {classOffering.LevelName || `Level ${classOffering.ClassLevelID}`}
          </h3>
          <p className="text-sm text-gray-600 mt-1">
            <span className="inline-flex items-center">
              <svg className="w-4 h-4 mr-1" fill="currentColor" viewBox="0 0 20 20">
                <path d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" />
              </svg>
              {classOffering.TeacherName || 'TBA'}
            </span>
          </p>
        </div>
        <span className={`px-3 py-1 rounded-full text-xs font-medium border ${getStatusColor(classOffering.Status)}`}>
          {classOffering.Status}
        </span>
      </div>

      {/* Schedule */}
      <div className="space-y-2 mb-4">
        <div className="flex items-center text-sm text-gray-600">
          <svg className="w-4 h-4 mr-2 text-gray-400" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M6 2a1 1 0 00-1 1v1H4a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-1V3a1 1 0 10-2 0v1H7V3a1 1 0 00-1-1zm0 5a1 1 0 000 2h8a1 1 0 100-2H6z" clipRule="evenodd" />
          </svg>
          <span>
            {formatDate(classOffering.StartDate)} - {formatDate(classOffering.EndDate)}
          </span>
        </div>
        {(classOffering.RoomName || classOffering.VenueOrRoom) && (
          <div className="flex items-center text-sm text-gray-600">
            <svg className="w-4 h-4 mr-2 text-gray-400" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M5.05 4.05a7 7 0 119.9 9.9L10 18.9l-4.95-4.95a7 7 0 010-9.9zM10 11a2 2 0 100-4 2 2 0 000 4z" clipRule="evenodd" />
            </svg>
            <span>{classOffering.RoomName || classOffering.VenueOrRoom}</span>
          </div>
        )}
      </div>

      {/* Enrollment Progress */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">Enrollment</span>
          <span className="font-semibold text-gray-900">
            {classOffering.EnrolledCount || 0} / {classOffering.MaxStudents || 12} students
          </span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-2">
          <div
            className={`h-2 rounded-full transition-all ${
              enrollmentPercentage >= 100
                ? 'bg-red-500'
                : enrollmentPercentage >= 75
                ? 'bg-yellow-500'
                : 'bg-green-500'
            }`}
            style={{ width: `${Math.min(enrollmentPercentage, 100)}%` }}
          />
        </div>
      </div>

      {/* Actions */}
      <div className="mt-4 pt-4 border-t border-gray-100 flex items-center justify-between gap-2">
        <button className="text-sm text-primary-600 hover:text-primary-700 font-medium flex items-center group-hover:translate-x-1 transition-transform">
          Manage Class
          <svg className="w-4 h-4 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <div className="flex items-center gap-2 flex-wrap justify-end">
          {onSetupShowcase && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSetupShowcase();
              }}
              title={linkedShowcase ? 'Edit linked Student Showcase' : 'Set up a Student Showcase for this class'}
              className={`inline-flex items-center px-2.5 py-1.5 text-xs font-semibold rounded-md border shadow-sm transition-colors ${
                linkedShowcase
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50 hover:text-gray-900'
              }`}
            >
              🎓 {linkedShowcase ? 'Showcase' : 'Student Show'}
            </button>
          )}
          <button
            type="button"
            onClick={handlePrintSignIn}
            disabled={isPrinting}
            title="Print Day 1 Class Sign-In Sheet"
            className="inline-flex items-center px-2.5 py-1.5 text-xs font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 hover:text-gray-900 border border-gray-200 rounded-md shadow-sm transition-colors"
          >
            {isPrinting ? (
              <span className="inline-block w-3.5 h-3.5 border-2 border-gray-400 border-t-transparent rounded-full animate-spin mr-1" />
            ) : (
              <svg className="w-3.5 h-3.5 mr-1 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
            )}
            Sign-In Sheet
          </button>

          {onDelete && (
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(); }}
              className="text-xs text-red-500 hover:text-red-700 font-medium px-2 py-1.5 rounded hover:bg-red-50 transition-colors"
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
