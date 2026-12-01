import React from 'react';

interface StatCardProps {
  title: string;
  value: string | number;
  icon: string;
  color?: 'blue' | 'green' | 'purple' | 'orange' | 'red' | 'gold';
  onClick?: () => void;
  trend?: {
    value: number;
    isPositive: boolean;
  };
}

export const StatCard: React.FC<StatCardProps> = ({ 
  title, 
  value, 
  icon, 
  color = 'blue',
  onClick,
  trend 
}) => {
  const colorClasses = {
    blue:   'bg-blue-50 text-blue-600 border-blue-200',
    green:  'bg-emerald-50 text-emerald-600 border-emerald-200',
    purple: 'bg-purple-50 text-purple-600 border-purple-200',
    orange: 'bg-orange-50 text-orange-600 border-orange-200',
    red:    'bg-rose-50 text-rose-700 border-rose-200',
    gold:   'bg-amber-50 text-amber-700 border-amber-200',
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={`bg-white rounded-xl shadow-card border border-slate-200/80 p-5 w-full text-left ${onClick ? 'hover:shadow-card-hover hover:border-slate-300 transition-all cursor-pointer' : 'cursor-default'}`}
      disabled={!onClick}
    >
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-gray-600 mb-1">{title}</p>
          <p className="text-3xl font-bold text-gray-900">{value}</p>
          {trend && (
            <p className={`text-sm mt-1 ${trend.isPositive ? 'text-green-600' : 'text-red-600'}`}>
              {trend.isPositive ? '↗' : '↘'} {Math.abs(trend.value)}%
            </p>
          )}
        </div>
        <div className={`w-12 h-12 rounded-lg border flex items-center justify-center text-xl ${colorClasses[color]}`}>
          {icon}
        </div>
      </div>
    </button>
  );
};